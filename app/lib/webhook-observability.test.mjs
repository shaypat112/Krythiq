import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const moduleUrl = (source) =>
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;

async function loadRoute(relativePath, replacements) {
  let source = await readFile(new URL(relativePath, import.meta.url), "utf8");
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

const eventsRoute = await readFile(new URL("../api/webhooks/events/route.ts", import.meta.url), "utf8");
const retryRoute = await readFile(
  new URL("../api/webhooks/events/[id]/retry/route.ts", import.meta.url),
  "utf8",
);
const sourceRoute = await readFile(new URL("../api/webhooks/[source]/route.ts", import.meta.url), "utf8");
const unifiedRoute = await readFile(new URL("../api/webhooks/route.ts", import.meta.url), "utf8");
const stripeRoute = await readFile(new URL("../api/stripe/webhook/route.ts", import.meta.url), "utf8");
const outgoingRetry = await readFile(new URL("../api/webhooks/retry/route.ts", import.meta.url), "utf8");
const webhooksUi = await readFile(new URL("../settings/profile/webhooks.tsx", import.meta.url), "utf8");

test("observability endpoints require verified admin auth", () => {
  assert.match(eventsRoute, /requireWebhookAdmin\(request\)/);
  assert.match(retryRoute, /requireWebhookAdmin\(request\)/);
  assert.match(eventsRoute, /listWebhookEvents/);
  assert.match(retryRoute, /retryWebhookEvent/);
  assert.match(eventsRoute, /RequestAuthError/);
  assert.match(retryRoute, /status: error.status/);
});

test("unified ingest routes keep the existing Stripe and outgoing webhook paths", () => {
  assert.match(sourceRoute, /ingestWebhookRequest/);
  assert.match(unifiedRoute, /x-krythiq-webhook-source/);
  assert.match(stripeRoute, /claimStripeWebhookEvent/);
  assert.match(stripeRoute, /processStripeEvent/);
  assert.match(outgoingRetry, /retryDeliveries/);
  assert.doesNotMatch(stripeRoute, /ingestWebhookRequest/);
});

test("settings webhook activity UI shows statuses, errors, and retry", () => {
  assert.match(webhooksUi, /Webhook activity/);
  assert.match(webhooksUi, /\/api\/webhooks\/events/);
  assert.match(webhooksUi, /Retry/);
  assert.match(webhooksUi, /processed/);
  assert.match(webhooksUi, /failed/);
  assert.match(webhooksUi, /received/);
});

test("observability routes reject missing credentials before listing events", async () => {
  const adminHelper = await readFile(
    new URL("./server/webhook-admin.ts", import.meta.url),
    "utf8",
  );
  assert.match(adminHelper, /requireVerifiedRequestAuth\(request\)/);
  assert.match(adminHelper, /isAdminAccess/);
  assert.match(adminHelper, /Administrator access required/);
  assert.match(eventsRoute, /status: error.status/);
  assert.match(retryRoute, /Missing webhook event id/);
});

test("events and retry API routes enforce admin auth and return stored activity", async () => {
  const nextServer = moduleUrl(
    "export const NextResponse = { json: (body, init) => Response.json(body, init) };",
  );
  const requestAuthError = moduleUrl(`
    export class RequestAuthError extends Error {
      constructor(message, status = 401) {
        super(message);
        this.status = status;
      }
    }
  `);
  const logger = moduleUrl("export function logServerError() {}");
  const webhookEvents = new URL("./webhook-events.ts", import.meta.url).href;

  const unauthenticated = moduleUrl(`
    import { RequestAuthError } from ${JSON.stringify(requestAuthError)};
    export async function requireWebhookAdmin() {
      throw new RequestAuthError("Unauthorized");
    }
  `);
  const { GET } = await loadRoute("../api/webhooks/events/route.ts", {
    "next/server": nextServer,
    "@/app/lib/webhook-events": webhookEvents,
    "@/app/lib/server/inbound-webhooks": moduleUrl(
      "export async function listWebhookEvents() { return []; }",
    ),
    "@/app/lib/server/webhook-admin": unauthenticated,
    "@/app/lib/server/supabaseRest": requestAuthError,
    "@/app/lib/server/logger": logger,
  });
  const denied = await GET(new Request("https://www.krythiq.dev/api/webhooks/events"));
  assert.equal(denied.status, 401);

  const authorizedAdmin = moduleUrl(`
    export async function requireWebhookAdmin() {
      return { userId: "admin-1", accessToken: "token" };
    }
  `);
  const { GET: listEvents } = await loadRoute("../api/webhooks/events/route.ts", {
    "next/server": nextServer,
    "@/app/lib/webhook-events": webhookEvents,
    "@/app/lib/server/inbound-webhooks": moduleUrl(`
      export async function listWebhookEvents() {
        return [{ id: "github:1", status: "failed", type: "repo.push", source: "github" }];
      }
    `),
    "@/app/lib/server/webhook-admin": authorizedAdmin,
    "@/app/lib/server/supabaseRest": requestAuthError,
    "@/app/lib/server/logger": logger,
  });
  const listed = await listEvents(
    new Request("https://www.krythiq.dev/api/webhooks/events?status=failed&limit=10"),
  );
  assert.equal(listed.status, 200);
  assert.equal((await listed.json()).events[0].status, "failed");

  const { POST } = await loadRoute("../api/webhooks/events/[id]/retry/route.ts", {
    "next/server": nextServer,
    "@/app/lib/server/inbound-webhooks": moduleUrl(`
      export async function retryWebhookEvent(id) {
        if (id === "missing") return { status: 404, error: "Webhook event not found." };
        return { status: 200, event: { id, status: "processed" } };
      }
    `),
    "@/app/lib/server/webhook-admin": authorizedAdmin,
    "@/app/lib/server/supabaseRest": requestAuthError,
    "@/app/lib/server/logger": logger,
  });
  const retried = await POST(
    new Request("https://www.krythiq.dev/api/webhooks/events/github:1/retry", {
      method: "POST",
    }),
    { params: Promise.resolve({ id: "github:1" }) },
  );
  assert.equal(retried.status, 200);
  assert.equal((await retried.json()).event.status, "processed");

  const missing = await POST(
    new Request("https://www.krythiq.dev/api/webhooks/events/missing/retry", {
      method: "POST",
    }),
    { params: Promise.resolve({ id: "missing" }) },
  );
  assert.equal(missing.status, 404);
});
