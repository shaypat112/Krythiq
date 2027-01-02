import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const moduleUrl = (source) =>
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const stateKey = "__krythiqWebhookIdempotencyFixture";

async function loadBillingModule() {
  let source = await readFile(new URL("./server/stripe-billing.ts", import.meta.url), "utf8");
  source = source.replace('import "server-only";', "");
  const replacements = {
    stripe: "stripe",
    "@/app/lib/token-packs": moduleUrl(
      "export const getConfiguredTokenPack = () => null; export const isTokenPackId = () => false;",
    ),
    "@/app/lib/stripe": moduleUrl(
      "export const getStripeClient = () => { throw new Error('stripe unused'); }; export const getStripeConfig = () => ({});",
    ),
    "@/app/lib/billing-plans": moduleUrl(
      "export const isConfiguredSubscriptionPrice = () => true;",
    ),
    "@/app/lib/stripe-webhook": new URL("./stripe-webhook.ts", import.meta.url).href,
    "@/app/lib/server/admin": moduleUrl(
      `export const adminSupabaseFetch = (...args) => globalThis.${stateKey}.fetch(...args);`,
    ),
    "@/app/lib/server/notifications": moduleUrl(
      "export async function createNotification() {}",
    ),
    "@/app/lib/server/supabaseRest": moduleUrl(
      "export const getSupabaseEnv = () => ({ url: 'https://example.supabase.co', anonKey: 'anon' });",
    ),
    "@/app/lib/server/logger": moduleUrl(`
      export function logServerInfo() {}
      export function logServerWarn(event, context) {
        globalThis.${stateKey}.logs.push({ level: "warn", event, context });
      }
      export function logServerError(event, error, context) {
        globalThis.${stateKey}.logs.push({
          level: "error",
          event,
          context,
          message: error instanceof Error ? error.message : String(error),
        });
      }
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

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createWebhookStore(options = {}) {
  const rows = new Map();
  const store = {
    rows,
    missingTable: Boolean(options.missingTable),
    legacy: Boolean(options.legacy),
    failStateUpdates: Boolean(options.failStateUpdates),
    delayMs: options.delayMs ?? 0,
    logs: [],
    async fetch(path, init = {}) {
      if (store.delayMs) {
        await new Promise((resolve) => setTimeout(resolve, store.delayMs));
      }
      if (store.missingTable) {
        return new Response("missing", { status: 404 });
      }

      const method = init.method ?? "GET";
      const url = new URL(`https://example.supabase.co/rest/v1/${path}`);
      const eventId = url.searchParams.get("event_id")?.replace(/^eq\./, "") ?? null;
      const statusFilter = url.searchParams.get("status")?.replace(/^eq\./, "") ?? null;
      const claimedBefore = url.searchParams.get("claimed_at")?.replace(/^lt\./, "") ?? null;
      const body = init.body ? JSON.parse(init.body) : null;

      if (store.legacy && body && ("status" in body || "claimed_at" in body || "updated_at" in body)) {
        return jsonResponse(
          {
            code: "PGRST204",
            message:
              "Could not find the 'status' column of 'stripe_webhook_events' in the schema cache",
          },
          400,
        );
      }
      if (
        store.legacy &&
        method === "GET" &&
        (url.searchParams.get("select") ?? "").includes("status")
      ) {
        return jsonResponse(
          {
            code: "PGRST204",
            message:
              "Could not find the 'status' column of 'stripe_webhook_events' in the schema cache",
          },
          400,
        );
      }

      if (method === "POST") {
        const id = body.event_id;
        if (rows.has(id)) return jsonResponse([]);
        const row = store.legacy
          ? {
              event_id: id,
              event_type: body.event_type,
              processed_at: body.processed_at,
            }
          : {
              event_id: id,
              event_type: body.event_type,
              status: body.status,
              claimed_at: body.claimed_at,
              updated_at: body.updated_at,
              processed_at: null,
            };
        rows.set(id, row);
        return jsonResponse([row], 201);
      }

      if (method === "GET") {
        const row = eventId ? rows.get(eventId) : null;
        return jsonResponse(row ? [row] : []);
      }

      if (method === "PATCH") {
        if (store.failStateUpdates && (body.status === "processed" || body.status === "failed")) {
          return new Response("write failed", { status: 500 });
        }
        const row = eventId ? rows.get(eventId) : null;
        if (!row) return jsonResponse([]);
        if (statusFilter && row.status !== statusFilter) return jsonResponse([]);
        if (claimedBefore && !(row.claimed_at < claimedBefore)) return jsonResponse([]);
        Object.assign(row, body);
        return jsonResponse([row]);
      }

      if (method === "DELETE") {
        if (eventId) rows.delete(eventId);
        return new Response(null, { status: 204 });
      }

      throw new Error(`Unexpected webhook store call: ${method} ${path}`);
    },
  };
  return store;
}

const billing = await loadBillingModule();
const {
  claimStripeWebhookEvent,
  markStripeWebhookEventFailed,
  markStripeWebhookEventProcessed,
} = billing;

function event(id) {
  return { id, type: "customer.subscription.updated" };
}

async function withStore(store, run) {
  globalThis[stateKey] = store;
  try {
    return await run();
  } finally {
    delete globalThis[stateKey];
  }
}

test("concurrent duplicate Stripe deliveries claim the event only once", async () => {
  const store = createWebhookStore({ delayMs: 15 });
  await withStore(store, async () => {
    const payload = event("evt_concurrent_1");
    const claims = await Promise.all([
      claimStripeWebhookEvent(payload),
      claimStripeWebhookEvent(payload),
    ]);
    assert.deepEqual(claims.slice().sort(), ["fresh", "in_progress"]);
    assert.equal(store.rows.size, 1);
    assert.equal(store.rows.get("evt_concurrent_1").status, "processing");

    let processed = 0;
    await Promise.all(
      claims.map(async (claim) => {
        if (claim !== "fresh") return;
        processed += 1;
        await markStripeWebhookEventProcessed(payload);
      }),
    );
    assert.equal(processed, 1);
    assert.equal(store.rows.get("evt_concurrent_1").status, "processed");
    assert.equal(await claimStripeWebhookEvent(payload), "duplicate");
  });
});

test("a failed webhook attempt can be retried and then skipped after success", async () => {
  const store = createWebhookStore();
  await withStore(store, async () => {
    const payload = event("evt_retry_1");
    assert.equal(await claimStripeWebhookEvent(payload), "fresh");
    await markStripeWebhookEventFailed(payload);
    assert.equal(store.rows.get("evt_retry_1").status, "failed");

    assert.equal(await claimStripeWebhookEvent(payload), "fresh");
    assert.equal(store.rows.get("evt_retry_1").status, "processing");
    await markStripeWebhookEventProcessed(payload);
    assert.equal(store.rows.get("evt_retry_1").status, "processed");
    assert.equal(await claimStripeWebhookEvent(payload), "duplicate");
  });
});

test("post-processing state update failures are logged at error level with the event id", async () => {
  const store = createWebhookStore({ failStateUpdates: true });
  await withStore(store, async () => {
    const payload = event("evt_mark_fail_1");
    assert.equal(await claimStripeWebhookEvent(payload), "fresh");
    await markStripeWebhookEventProcessed(payload);
    const processedFailure = store.logs.find(
      (entry) =>
        entry.level === "error" &&
        entry.event === "stripe.webhook.idempotency_state_update_failed",
    );
    assert.ok(processedFailure);
    assert.equal(processedFailure.context.eventId, "evt_mark_fail_1");
    assert.equal(processedFailure.context.status, "processed");
    assert.equal(processedFailure.context.httpStatus, 500);

    store.logs.length = 0;
    await markStripeWebhookEventFailed(payload);
    const failedFailure = store.logs.find(
      (entry) =>
        entry.level === "error" &&
        entry.event === "stripe.webhook.idempotency_state_update_failed",
    );
    assert.ok(failedFailure);
    assert.equal(failedFailure.context.eventId, "evt_mark_fail_1");
    assert.equal(failedFailure.context.status, "failed");
  });
});

test("a missing stripe_webhook_events table warns loudly and stays observable", async () => {
  const store = createWebhookStore({ missingTable: true });
  await withStore(store, async () => {
    const previous = process.env.STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY;
    delete process.env.STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY;
    try {
      assert.equal(await claimStripeWebhookEvent(event("evt_missing_1")), "unavailable");
      const warning = store.logs.find(
        (entry) =>
          entry.level === "warn" &&
          entry.event === "stripe.webhook.idempotency_table_missing",
      );
      assert.ok(warning);
      assert.equal(warning.context.eventId, "evt_missing_1");
      assert.equal(warning.context.required, false);

      process.env.STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY = "true";
      store.logs.length = 0;
      assert.equal(await claimStripeWebhookEvent(event("evt_missing_2")), "unavailable");
      assert.equal(store.logs[0].context.required, true);
    } finally {
      if (previous === undefined) delete process.env.STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY;
      else process.env.STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY = previous;
    }
  });
});

test("legacy webhook tables without a status column still claim atomically", async () => {
  const store = createWebhookStore({ legacy: true });
  await withStore(store, async () => {
    const payload = event("evt_legacy_1");
    assert.equal(await claimStripeWebhookEvent(payload), "fresh");
    assert.equal(await claimStripeWebhookEvent(payload), "duplicate");
    await markStripeWebhookEventFailed(payload);
    assert.equal(store.rows.has("evt_legacy_1"), false);
    assert.equal(await claimStripeWebhookEvent(payload), "fresh");
    await markStripeWebhookEventProcessed(payload);
    assert.equal(store.rows.get("evt_legacy_1").event_id, "evt_legacy_1");
  });
});
