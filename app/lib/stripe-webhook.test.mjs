import assert from "node:assert/strict";
import test from "node:test";
import {
  interpretExistingStripeWebhookEvent,
  interpretStripeWebhookClaim,
  interpretStripeWebhookInsert,
  isMissingStripeWebhookColumn,
  isMissingStripeWebhookEventsTable,
  isStaleStripeWebhookProcessing,
  readStripeWebhookEventStatus,
  STRIPE_WEBHOOK_PROCESSING_STALE_MS,
  stripeWebhookRequiresIdempotency,
} from "./stripe-webhook.ts";

test("webhook idempotency lookup distinguishes missing tables, duplicates, and failures", () => {
  assert.equal(interpretStripeWebhookClaim(404, []), "unavailable");
  assert.equal(interpretStripeWebhookClaim(406, []), "unavailable");
  assert.equal(interpretStripeWebhookClaim(200, []), "fresh");
  assert.equal(
    interpretStripeWebhookClaim(200, [{ event_id: "evt_123" }]),
    "duplicate",
  );
  assert.equal(interpretStripeWebhookClaim(500, []), "error");
  assert.equal(
    interpretStripeWebhookClaim(200, { event_id: "evt_123" }),
    "error",
  );
  assert.equal(isMissingStripeWebhookEventsTable(404), true);
  assert.equal(isMissingStripeWebhookEventsTable(200), false);
});

test("atomic insert treats a returned row as claimed and an empty representation as a conflict", () => {
  assert.equal(
    interpretStripeWebhookInsert(201, [{ event_id: "evt_123" }]),
    "claimed",
  );
  assert.equal(interpretStripeWebhookInsert(200, []), "conflict");
  assert.equal(interpretStripeWebhookInsert(201, []), "conflict");
  assert.equal(interpretStripeWebhookInsert(409, []), "conflict");
  assert.equal(interpretStripeWebhookInsert(200, ""), "conflict");
  assert.equal(interpretStripeWebhookInsert(404, []), "unavailable");
  assert.equal(interpretStripeWebhookInsert(500, []), "error");
  assert.equal(interpretStripeWebhookInsert(201, { event_id: "evt_123" }), "error");
  assert.equal(interpretStripeWebhookInsert(201, [{}]), "error");
});

test("existing webhook rows skip processed events, retry failed ones, and wait on in-flight work", () => {
  const now = Date.parse("2026-12-27T04:00:00.000Z");
  assert.equal(
    interpretExistingStripeWebhookEvent({
      event_id: "evt_processed",
      status: "processed",
    }),
    "duplicate",
  );
  assert.equal(
    interpretExistingStripeWebhookEvent({ event_id: "evt_legacy" }),
    "duplicate",
  );
  assert.equal(
    interpretExistingStripeWebhookEvent({
      event_id: "evt_failed",
      status: "failed",
    }),
    "retry",
  );
  assert.equal(
    interpretExistingStripeWebhookEvent(
      {
        event_id: "evt_processing",
        status: "processing",
        claimed_at: "2026-12-27T03:59:00.000Z",
      },
      now,
    ),
    "in_progress",
  );
  assert.equal(
    interpretExistingStripeWebhookEvent(
      {
        event_id: "evt_stale",
        status: "processing",
        claimed_at: "2026-12-27T03:50:00.000Z",
      },
      now,
    ),
    "retry",
  );
  assert.equal(interpretExistingStripeWebhookEvent(null), "error");
  assert.equal(interpretExistingStripeWebhookEvent({ status: "processed" }), "error");
  assert.equal(readStripeWebhookEventStatus("processing"), "processing");
  assert.equal(readStripeWebhookEventStatus("unknown"), null);
  assert.equal(
    isStaleStripeWebhookProcessing("2026-12-27T03:50:00.000Z", now),
    true,
  );
  assert.equal(isStaleStripeWebhookProcessing("not-a-date", now), false);
  assert.equal(STRIPE_WEBHOOK_PROCESSING_STALE_MS, 5 * 60 * 1000);
});

test("missing status columns and the production idempotency flag are detected clearly", () => {
  assert.equal(
    isMissingStripeWebhookColumn(
      400,
      '{"code":"PGRST204","message":"Could not find the \'status\' column of \'stripe_webhook_events\' in the schema cache"}',
    ),
    true,
  );
  assert.equal(isMissingStripeWebhookColumn(500, "PGRST204"), false);
  assert.equal(isMissingStripeWebhookColumn(400, "duplicate key"), false);
  assert.equal(stripeWebhookRequiresIdempotency({}), false);
  assert.equal(
    stripeWebhookRequiresIdempotency({ STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY: "true" }),
    true,
  );
  assert.equal(
    stripeWebhookRequiresIdempotency({ STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY: "1" }),
    true,
  );
  assert.equal(
    stripeWebhookRequiresIdempotency({ STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY: "yes" }),
    true,
  );
  assert.equal(
    stripeWebhookRequiresIdempotency({ STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY: "false" }),
    false,
  );
});
