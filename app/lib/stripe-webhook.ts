export type StripeWebhookClaim =
  "fresh" | "duplicate" | "unavailable" | "error";

export type StripeWebhookInsertResult =
  "claimed" | "conflict" | "unavailable" | "error";

export type StripeWebhookEventStatus = "processing" | "processed" | "failed";

export type StripeWebhookExistingDecision =
  "duplicate" | "retry" | "in_progress" | "error";

export const STRIPE_WEBHOOK_PROCESSING_STALE_MS = 5 * 60 * 1000;

export function interpretStripeWebhookClaim(
  status: number,
  rows: unknown,
): StripeWebhookClaim {
  if (isMissingStripeWebhookEventsTable(status)) return "unavailable";
  if (status < 200 || status >= 300) return "error";
  if (!Array.isArray(rows)) return "error";
  const eventId =
    rows[0] && typeof rows[0] === "object"
      ? (rows[0] as { event_id?: unknown }).event_id
      : null;
  return typeof eventId === "string" && eventId ? "duplicate" : "fresh";
}

export function isMissingStripeWebhookEventsTable(status: number) {
  return status === 404 || status === 406;
}

export function interpretStripeWebhookInsert(
  status: number,
  rows: unknown,
): StripeWebhookInsertResult {
  if (isMissingStripeWebhookEventsTable(status)) return "unavailable";
  if (status === 409) return "conflict";
  if (status < 200 || status >= 300) return "error";
  if (rows == null || rows === "") return "conflict";
  if (!Array.isArray(rows)) return "error";
  if (rows.length === 0) return "conflict";
  const eventId =
    rows[0] && typeof rows[0] === "object"
      ? (rows[0] as { event_id?: unknown }).event_id
      : null;
  return typeof eventId === "string" && eventId ? "claimed" : "error";
}

export function isMissingStripeWebhookColumn(status: number, body: string) {
  if (status !== 400 && status !== 404) return false;
  return (
    /PGRST204/.test(body) ||
    /Could not find the '[^']+' column of 'stripe_webhook_events'/i.test(body)
  );
}

export function stripeWebhookRequiresIdempotency(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
) {
  const value = env.STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

export function readStripeWebhookEventStatus(
  value: unknown,
): StripeWebhookEventStatus | null {
  return value === "processing" || value === "processed" || value === "failed"
    ? value
    : null;
}

export function isStaleStripeWebhookProcessing(
  claimedAt: unknown,
  now = Date.now(),
  staleMs = STRIPE_WEBHOOK_PROCESSING_STALE_MS,
) {
  if (typeof claimedAt !== "string" || !claimedAt) return false;
  const claimedMs = Date.parse(claimedAt);
  if (!Number.isFinite(claimedMs)) return false;
  return now - claimedMs >= staleMs;
}

export function interpretExistingStripeWebhookEvent(
  row: unknown,
  now = Date.now(),
  staleMs = STRIPE_WEBHOOK_PROCESSING_STALE_MS,
): StripeWebhookExistingDecision {
  if (!row || typeof row !== "object") return "error";
  const record = row as {
    event_id?: unknown;
    status?: unknown;
    claimed_at?: unknown;
  };
  if (typeof record.event_id !== "string" || !record.event_id) return "error";

  const status = readStripeWebhookEventStatus(record.status);
  // Legacy rows were inserted only after a successful handler, so a missing
  // status column means the event was already processed.
  if (!status || status === "processed") return "duplicate";
  if (status === "failed") return "retry";
  return isStaleStripeWebhookProcessing(record.claimed_at, now, staleMs)
    ? "retry"
    : "in_progress";
}
