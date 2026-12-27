import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import Stripe from "stripe";
import { hmacSha256Hex } from "./webhook-events.ts";

const moduleUrl = (source) =>
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;

async function loadInboundWebhooks() {
  let source = await readFile(new URL("./server/inbound-webhooks.ts", import.meta.url), "utf8");
  source = source.replace('import "server-only";', "");
  const replacements = {
    "@/app/lib/stripe": new URL("./stripe.ts", import.meta.url).href,
    "@/app/lib/webhook-events": new URL("./webhook-events.ts", import.meta.url).href,
    "@/app/lib/stripe-webhook": new URL("./stripe-webhook.ts", import.meta.url).href,
    "@/app/lib/server/admin": moduleUrl(
      "export async function adminSupabaseFetch() { return new Response('missing', { status: 404 }); }",
    ),
    "@/app/lib/server/logger": moduleUrl(
      "export function logServerInfo() {} export function logServerWarn() {} export function logServerError() {}",
    ),
    "@/app/lib/server/workspace-sandbox": moduleUrl(
      "export function getWorkspaceSandboxProvider() { return { available: false }; }",
    ),
    "@/app/lib/server/stripe-billing": moduleUrl(`
      export async function claimStripeWebhookEvent() { return "fresh"; }
      export async function processStripeEvent() {}
      export async function markStripeWebhookEventFailed() {}
      export async function markStripeWebhookEventProcessed() {}
    `),
  };
  for (const [specifier, target] of Object.entries(replacements)) {
    source = source.replaceAll(`"${specifier}"`, JSON.stringify(target));
  }
  return import(
    moduleUrl(
      ts.transpileModule(source, {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
        },
      }).outputText,
    )
  );
}

const inbound = await loadInboundWebhooks();
const {
  dispatchWebhookWorkflow,
  ingestWebhookRequest,
  listWebhookEvents,
  processNormalizedWebhookEvent,
  resetInboundWebhookStateForTests,
  retryWebhookEvent,
  setInboundWebhookTestHooks,
} = inbound;

const githubSecret = "github-webhook-secret";
const internalSecret = "internal-webhook-secret";

function sign(secret, body) {
  return `sha256=${hmacSha256Hex(secret, body)}`;
}

function githubHeaders(body, extra = {}) {
  return new Headers({
    "x-hub-signature-256": sign(githubSecret, body),
    "x-github-delivery": extra.deliveryId ?? "delivery-1",
    "x-github-event": extra.event ?? "push",
    "x-real-ip": extra.ip ?? "203.0.113.10",
    ...extra.headers,
  });
}

test.beforeEach(() => {
  resetInboundWebhookStateForTests();
  process.env.GITHUB_WEBHOOK_SECRET = githubSecret;
  process.env.INTERNAL_WEBHOOK_SECRET = internalSecret;
});

test("GitHub ingest verifies signatures, routes push events, and skips duplicates", async () => {
  const body = JSON.stringify({
    ref: "refs/heads/main",
    after: "abc123",
    repository: { full_name: "acme/app", html_url: "https://github.com/acme/app" },
  });

  const missingSecret = await (async () => {
    delete process.env.GITHUB_WEBHOOK_SECRET;
    const result = await ingestWebhookRequest({
      source: "github",
      rawBody: body,
      headers: githubHeaders(body),
    });
    process.env.GITHUB_WEBHOOK_SECRET = githubSecret;
    return result;
  })();
  assert.equal(missingSecret.status, 503);

  const invalid = await ingestWebhookRequest({
    source: "github",
    rawBody: body,
    headers: new Headers({
      "x-hub-signature-256": "sha256=deadbeef",
      "x-github-delivery": "delivery-1",
      "x-github-event": "push",
    }),
  });
  assert.equal(invalid.status, 401);

  const missingHeaders = await ingestWebhookRequest({
    source: "github",
    rawBody: body,
    headers: new Headers({
      "x-hub-signature-256": sign(githubSecret, body),
    }),
  });
  assert.equal(missingHeaders.status, 400);

  const accepted = await ingestWebhookRequest({
    source: "github",
    rawBody: body,
    headers: githubHeaders(body),
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.status, "processed");
  assert.equal(accepted.body.type, "repo.push");

  const duplicate = await ingestWebhookRequest({
    source: "github",
    rawBody: body,
    headers: githubHeaders(body),
  });
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.body.duplicate, true);

  const events = await listWebhookEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0].status, "processed");
  assert.equal(events[0].result.action, "scan.trigger");
});

test("internal ingest fails closed, accepts HMAC or bearer auth, and routes workflow actions", async () => {
  const jitBody = JSON.stringify({
    id: "jit-1",
    type: "jit.requested",
    subject: "user-1",
    resource: "repo:acme/app",
    ttlSeconds: 900,
  });

  delete process.env.INTERNAL_WEBHOOK_SECRET;
  const unconfigured = await ingestWebhookRequest({
    source: "internal",
    rawBody: jitBody,
    headers: new Headers({
      "x-krythiq-webhook-signature": sign(internalSecret, jitBody),
    }),
  });
  assert.equal(unconfigured.status, 503);
  process.env.INTERNAL_WEBHOOK_SECRET = internalSecret;

  const tampered = await ingestWebhookRequest({
    source: "internal",
    rawBody: jitBody,
    headers: new Headers({
      "x-krythiq-webhook-signature": sign("wrong", jitBody),
    }),
  });
  assert.equal(tampered.status, 401);

  const accepted = await ingestWebhookRequest({
    source: "internal",
    rawBody: jitBody,
    headers: new Headers({
      authorization: `Bearer ${internalSecret}`,
    }),
  });
  assert.equal(accepted.status, 200);
  const events = await listWebhookEvents({ status: "processed" });
  assert.equal(events[0].result.action, "jit.provision");

  const connected = await ingestWebhookRequest({
    source: "internal",
    rawBody: JSON.stringify({
      id: "repo-1",
      type: "repo.connected",
      repository: { full_name: "acme/app" },
    }),
    headers: new Headers({
      "x-krythiq-webhook-signature": sign(
        internalSecret,
        JSON.stringify({
          id: "repo-1",
          type: "repo.connected",
          repository: { full_name: "acme/app" },
        }),
      ),
    }),
  });
  assert.equal(connected.status, 200);

  const unknown = await ingestWebhookRequest({
    source: "internal",
    rawBody: JSON.stringify({ id: "misc-1", type: "custom.event" }),
    headers: new Headers({
      "x-krythiq-webhook-signature": sign(
        internalSecret,
        JSON.stringify({ id: "misc-1", type: "custom.event" }),
      ),
    }),
  });
  assert.equal(unknown.status, 200);
  const logged = (await listWebhookEvents()).find((event) => event.deliveryId === "misc-1");
  assert.equal(logged.result.action, "log.unrecognized");
});

test("webhook ingest rate-limits a noisy client and rejects unknown sources", async () => {
  const body = JSON.stringify({ zen: "ok" });
  let last = null;
  for (let index = 0; index < 61; index += 1) {
    last = await ingestWebhookRequest({
      source: "github",
      rawBody: body,
      headers: githubHeaders(body, { deliveryId: `ping-${index}`, event: "ping" }),
    });
  }
  assert.equal(last.status, 429);

  resetInboundWebhookStateForTests();
  process.env.GITHUB_WEBHOOK_SECRET = githubSecret;
  const unknown = await ingestWebhookRequest({
    source: "pagerduty",
    rawBody: body,
    headers: new Headers(),
  });
  assert.equal(unknown.status, 404);

  const invalidJson = await ingestWebhookRequest({
    source: "github",
    rawBody: "{",
    headers: githubHeaders("{", { event: "ping" }),
  });
  assert.equal(invalidJson.status, 400);
});

test("transient handler failures retry with backoff and permanent failures stay retryable", async () => {
  let attempts = 0;
  setInboundWebhookTestHooks({
    dispatch: async (event) => {
      attempts += 1;
      if (attempts < 3) throw new Error("temporary network timeout");
      return dispatchWebhookWorkflow(event);
    },
  });

  const body = JSON.stringify({
    action: "opened",
    pull_request: { number: 12 },
    repository: { full_name: "acme/app" },
  });
  const retried = await ingestWebhookRequest({
    source: "github",
    rawBody: body,
    headers: githubHeaders(body, { deliveryId: "pr-1", event: "pull_request" }),
  });
  assert.equal(retried.status, 200);
  assert.equal(attempts, 3);
  const processed = (await listWebhookEvents())[0];
  assert.equal(processed.status, "processed");
  assert.equal(processed.attempts, 3);
  assert.equal(processed.result.action, "pr.analyze");

  resetInboundWebhookStateForTests();
  process.env.GITHUB_WEBHOOK_SECRET = githubSecret;
  setInboundWebhookTestHooks({
    dispatch: async () => {
      throw new Error("permanent handler failure");
    },
  });
  const failed = await ingestWebhookRequest({
    source: "github",
    rawBody: body,
    headers: githubHeaders(body, { deliveryId: "pr-2", event: "pull_request" }),
  });
  assert.equal(failed.status, 500);
  const failedEvents = await listWebhookEvents({ status: "failed" });
  assert.equal(failedEvents.length, 1);
  assert.equal(failedEvents[0].error, "permanent handler failure");

  const notFailed = await retryWebhookEvent("missing");
  assert.equal(notFailed.status, 404);
  const processedRetry = await retryWebhookEvent(processed.id);
  assert.equal(processedRetry.status, 404);

  setInboundWebhookTestHooks({
    dispatch: dispatchWebhookWorkflow,
  });
  const manual = await retryWebhookEvent(failedEvents[0].id);
  assert.equal(manual.status, 200);
  assert.equal(manual.event.status, "processed");

  const alreadyProcessed = await retryWebhookEvent(failedEvents[0].id);
  assert.equal(alreadyProcessed.status, 409);
});

test("in-progress deliveries are not processed twice", async () => {
  const event = {
    id: "github:lock-1",
    source: "github",
    type: "repo.push",
    deliveryId: "lock-1",
    receivedAt: new Date().toISOString(),
    payload: { ref: "refs/heads/main" },
  };
  setInboundWebhookTestHooks({
    dispatch: async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return {
        action: "scan.trigger",
        handled: true,
        details: { queued: true },
      };
    },
  });
  const first = processNormalizedWebhookEvent(event);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = await processNormalizedWebhookEvent(event);
  const firstResult = await first;
  assert.equal(firstResult.event.status, "processed");
  assert.equal(second.decision, "in_progress");
});

test("Stripe unified ingest verifies signatures and records invoice payments", async () => {
  const previous = {
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  process.env.STRIPE_SECRET_KEY = "sk_test_webhook_pipeline";
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = "pk_test_webhook_pipeline";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_pipeline_secret";
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  const payload = JSON.stringify({
    id: "evt_invoice_paid_1",
    object: "event",
    type: "invoice.paid",
    livemode: false,
    data: { object: { id: "in_123" } },
  });
  const stripe = new Stripe("sk_test_webhook_pipeline");
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: "whsec_pipeline_secret",
  });

  try {
    const missing = await ingestWebhookRequest({
      source: "stripe",
      rawBody: payload,
      headers: new Headers(),
    });
    assert.equal(missing.status, 400);

    const invalid = await ingestWebhookRequest({
      source: "stripe",
      rawBody: payload,
      headers: new Headers({ "stripe-signature": "t=1,v1=deadbeef" }),
    });
    assert.equal(invalid.status, 400);

    const accepted = await ingestWebhookRequest({
      source: "stripe",
      rawBody: payload,
      headers: new Headers({ "stripe-signature": signature }),
    });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.type, "stripe.invoice.paid");
    const events = await listWebhookEvents();
    assert.equal(events[0].result.action, "billing.sync");
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("oversized bodies and the shared POST /api/webhooks source header are handled", async () => {
  const huge = "x".repeat(1_048_577);
  const oversized = await ingestWebhookRequest({
    source: "github",
    rawBody: huge,
    headers: new Headers({ "x-real-ip": "203.0.113.11" }),
  });
  assert.equal(oversized.status, 400);

  const body = JSON.stringify({ id: "internal-route-1", type: "repo.connected" });
  const accepted = await ingestWebhookRequest({
    source: "internal",
    rawBody: body,
    headers: new Headers({
      "x-krythiq-webhook-signature": `sha256=${createHmac("sha256", internalSecret).update(body).digest("hex")}`,
    }),
  });
  assert.equal(accepted.status, 200);
});
