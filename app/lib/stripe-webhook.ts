export type StripeWebhookClaim =
  "fresh" | "duplicate" | "unavailable" | "error";

export function interpretStripeWebhookClaim(
  status: number,
  rows: unknown,
): StripeWebhookClaim {
  if (status === 404 || status === 406) return "unavailable";
  if (status < 200 || status >= 300) return "error";
  if (!Array.isArray(rows)) return "error";
  const eventId =
    rows[0] && typeof rows[0] === "object"
      ? (rows[0] as { event_id?: unknown }).event_id
      : null;
  return typeof eventId === "string" && eventId ? "duplicate" : "fresh";
}
