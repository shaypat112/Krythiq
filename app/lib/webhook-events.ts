import { createHmac, timingSafeEqual } from "node:crypto";

export const WEBHOOK_SOURCES = ["github", "stripe", "internal"] as const;
export type WebhookSource = (typeof WEBHOOK_SOURCES)[number];

export const WEBHOOK_STATUSES = [
  "received",
  "processing",
  "processed",
  "failed",
] as const;
export type WebhookEventStatus = (typeof WEBHOOK_STATUSES)[number];

export const WORKFLOW_ACTIONS = [
  "sandbox.prepare",
  "scan.trigger",
  "pr.analyze",
  "jit.provision",
  "billing.sync",
  "log.unrecognized",
] as const;
export type WorkflowAction = (typeof WORKFLOW_ACTIONS)[number];

export type NormalizedWebhookEvent = {
  id: string;
  source: WebhookSource;
  type: string;
  deliveryId: string;
  receivedAt: string;
  payload: Record<string, unknown>;
};

export type StoredWebhookEvent = NormalizedWebhookEvent & {
  status: WebhookEventStatus;
  attempts: number;
  error: string | null;
  result: Record<string, unknown> | null;
  updatedAt: string;
  processedAt: string | null;
};

export type WebhookClaimDecision =
  | "fresh"
  | "duplicate"
  | "retry"
  | "in_progress";

export const WEBHOOK_MAX_BODY_BYTES = 1_048_576;
export const WEBHOOK_MAX_ATTEMPTS = 3;
export const WEBHOOK_PROCESSING_STALE_MS = 5 * 60 * 1000;
export const WEBHOOK_RATE_LIMIT = 60;
export const WEBHOOK_RATE_WINDOW_MS = 60_000;
export const WEBHOOK_RATE_MAX_KEYS = 10_000;

const encoder = new TextEncoder();

export function isWebhookSource(value: unknown): value is WebhookSource {
  return (
    typeof value === "string" &&
    (WEBHOOK_SOURCES as readonly string[]).includes(value)
  );
}

export function parseWebhookSource(value: unknown): WebhookSource | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return isWebhookSource(normalized) ? normalized : null;
}

export function isWebhookEventStatus(
  value: unknown,
): value is WebhookEventStatus {
  return (
    typeof value === "string" &&
    (WEBHOOK_STATUSES as readonly string[]).includes(value)
  );
}

export function readWebhookSecret(
  env: NodeJS.ProcessEnv | Record<string, string | undefined>,
  name: string,
) {
  return env[name]?.trim() ?? "";
}

export function webhookSecretsConfigured(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
) {
  return {
    github: Boolean(readWebhookSecret(env, "GITHUB_WEBHOOK_SECRET")),
    stripe: Boolean(readWebhookSecret(env, "STRIPE_WEBHOOK_SECRET")),
    internal: Boolean(readWebhookSecret(env, "INTERNAL_WEBHOOK_SECRET")),
  };
}

function asBuffer(value: string) {
  return Buffer.from(value);
}

export function timingSafeEqualText(left: string, right: string) {
  const leftBytes = asBuffer(left);
  const rightBytes = asBuffer(right);
  if (leftBytes.length !== rightBytes.length) {
    const dummy = Buffer.alloc(leftBytes.length);
    timingSafeEqual(leftBytes, dummy);
    return false;
  }
  return timingSafeEqual(leftBytes, rightBytes);
}

export function hmacSha256Hex(secret: string, payload: string) {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

export function parseSignatureHeader(header: string | null | undefined) {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed) return null;
  const prefixed = trimmed.match(/^sha256=([0-9a-f]+)$/i);
  if (prefixed?.[1]) return prefixed[1].toLowerCase();
  if (/^[0-9a-f]+$/i.test(trimmed)) return trimmed.toLowerCase();
  return null;
}

export function verifyHmacSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
) {
  if (!secret) return false;
  const provided = parseSignatureHeader(signatureHeader);
  if (!provided) return false;
  const expected = hmacSha256Hex(secret, rawBody);
  return timingSafeEqualText(provided, expected);
}

export function verifyGitHubSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
) {
  return verifyHmacSignature(rawBody, signatureHeader, secret);
}

export function verifyInternalSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
) {
  return verifyHmacSignature(rawBody, signatureHeader, secret);
}

export function verifyInternalBearer(
  authorization: string | null | undefined,
  secret: string,
) {
  if (!secret || !authorization) return false;
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim() ?? "";
  if (!token) return false;
  return timingSafeEqualText(token, secret);
}

export function verifyInternalRequest(options: {
  rawBody: string;
  signatureHeader: string | null | undefined;
  authorization: string | null | undefined;
  secret: string;
}) {
  if (!options.secret) return false;
  if (verifyInternalSignature(options.rawBody, options.signatureHeader, options.secret)) {
    return true;
  }
  return verifyInternalBearer(options.authorization, options.secret);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

export function githubEventType(eventName: string, payload: Record<string, unknown>) {
  const name = eventName.trim().toLowerCase();
  if (name === "push") return "repo.push";
  if (name === "pull_request") return "repo.pull_request";
  if (name === "ping") return "github.ping";
  if (name === "repository") {
    const action = readString(payload.action).toLowerCase();
    return action === "created" || action === "added" || !action
      ? "repo.connected"
      : `github.repository.${action}`;
  }
  if (name === "installation" || name === "installation_repositories") {
    const action = readString(payload.action).toLowerCase();
    return action === "created" || action === "added" || !action
      ? "repo.connected"
      : `github.${name}.${action}`;
  }
  return name ? `github.${name}` : "github.unknown";
}

export function stripeEventType(eventType: string) {
  const type = eventType.trim();
  if (!type) return "stripe.unknown";
  return type.startsWith("stripe.") ? type : `stripe.${type}`;
}

export function internalEventType(payload: Record<string, unknown>) {
  return readString(payload.type) || readString(payload.event) || "internal.unknown";
}

export function normalizeGitHubEvent(options: {
  eventName: string;
  deliveryId: string;
  payload: unknown;
  receivedAt?: string;
}): NormalizedWebhookEvent {
  const payload = asRecord(options.payload);
  const deliveryId = options.deliveryId.trim();
  if (!deliveryId) {
    throw new Error("GitHub delivery id is required.");
  }
  return {
    id: `github:${deliveryId}`,
    source: "github",
    type: githubEventType(options.eventName, payload),
    deliveryId,
    receivedAt: options.receivedAt ?? new Date().toISOString(),
    payload,
  };
}

export function normalizeStripeEvent(options: {
  event: { id?: unknown; type?: unknown; data?: unknown };
  receivedAt?: string;
}): NormalizedWebhookEvent {
  const eventId = readString(options.event.id);
  if (!eventId) {
    throw new Error("Stripe event id is required.");
  }
  const payload = asRecord(options.event);
  return {
    id: `stripe:${eventId}`,
    source: "stripe",
    type: stripeEventType(readString(options.event.type)),
    deliveryId: eventId,
    receivedAt: options.receivedAt ?? new Date().toISOString(),
    payload,
  };
}

export function normalizeInternalEvent(options: {
  payload: unknown;
  deliveryId?: string | null;
  receivedAt?: string;
}): NormalizedWebhookEvent {
  const payload = asRecord(options.payload);
  const deliveryId =
    readString(options.deliveryId) ||
    readString(payload.id) ||
    readString(payload.deliveryId) ||
    readString(payload.delivery_id);
  if (!deliveryId) {
    throw new Error("Internal webhook delivery id is required.");
  }
  return {
    id: `internal:${deliveryId}`,
    source: "internal",
    type: internalEventType(payload),
    deliveryId,
    receivedAt: options.receivedAt ?? new Date().toISOString(),
    payload,
  };
}

export function resolveWorkflowAction(type: string): WorkflowAction {
  switch (type) {
    case "repo.connected":
      return "sandbox.prepare";
    case "repo.push":
      return "scan.trigger";
    case "repo.pull_request":
      return "pr.analyze";
    case "jit.requested":
      return "jit.provision";
    case "stripe.invoice.paid":
      return "billing.sync";
    default:
      return "log.unrecognized";
  }
}

export function webhookRetryDelayMs(attempt: number) {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  return Math.min(1_000, 50 * 2 ** (safeAttempt - 1));
}

export function isTransientWebhookError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /timeout|temporar|unavailable|econnreset|503|429|network/i.test(message);
}

export function shouldRetryWebhookAttempt(
  error: unknown,
  attempt: number,
  maxAttempts = WEBHOOK_MAX_ATTEMPTS,
) {
  return attempt < maxAttempts && isTransientWebhookError(error);
}

export function isStaleWebhookProcessing(
  updatedAt: unknown,
  now = Date.now(),
  staleMs = WEBHOOK_PROCESSING_STALE_MS,
) {
  if (typeof updatedAt !== "string" || !updatedAt) return false;
  const updatedMs = Date.parse(updatedAt);
  if (!Number.isFinite(updatedMs)) return false;
  return now - updatedMs >= staleMs;
}

export function interpretWebhookClaim(
  existing: Pick<StoredWebhookEvent, "status" | "updatedAt"> | null,
  now = Date.now(),
): WebhookClaimDecision {
  if (!existing) return "fresh";
  if (existing.status === "processed") return "duplicate";
  if (existing.status === "failed" || existing.status === "received") return "retry";
  if (existing.status === "processing") {
    return isStaleWebhookProcessing(existing.updatedAt, now) ? "retry" : "in_progress";
  }
  return "retry";
}

export function canRetryWebhookEvent(status: WebhookEventStatus) {
  return status === "failed";
}

export function sanitizeWebhookError(error: unknown) {
  const message = error instanceof Error ? error.message : "Webhook processing failed.";
  return message.replace(/\s+/g, " ").trim().slice(0, 500) || "Webhook processing failed.";
}

export function capWebhookPayload(payload: Record<string, unknown>) {
  const serialized = JSON.stringify(payload);
  if (serialized.length <= 256_000) return payload;
  return {
    truncated: true,
    preview: serialized.slice(0, 256_000),
  };
}

export function webhookClientAddress(headers: Headers) {
  return (
    headers.get("x-real-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",", 1)[0]?.trim() ||
    "unknown"
  );
}

type RateBucket = { count: number; resetAt: number };

export function createWebhookRateLimiter(options?: {
  limit?: number;
  windowMs?: number;
  maxKeys?: number;
}) {
  const limit = options?.limit ?? WEBHOOK_RATE_LIMIT;
  const windowMs = options?.windowMs ?? WEBHOOK_RATE_WINDOW_MS;
  const maxKeys = options?.maxKeys ?? WEBHOOK_RATE_MAX_KEYS;
  const buckets = new Map<string, RateBucket>();

  function prune(now: number) {
    if (buckets.size < maxKeys) return;
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
    if (buckets.size >= maxKeys) {
      const oldest = buckets.keys().next().value;
      if (oldest) buckets.delete(oldest);
    }
  }

  return {
    check(key: string, now = Date.now()) {
      prune(now);
      let bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        bucket = { count: 0, resetAt: now + windowMs };
        buckets.set(key, bucket);
      }
      bucket.count += 1;
      const remaining = Math.max(0, limit - bucket.count);
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      return {
        allowed: bucket.count <= limit,
        remaining,
        retryAfter,
        limit,
        resetAt: bucket.resetAt,
      };
    },
    reset() {
      buckets.clear();
    },
    size() {
      return buckets.size;
    },
  };
}

export function parseJsonPayload(rawBody: string) {
  if (!rawBody.trim()) {
    throw new Error("Webhook payload is empty.");
  }
  try {
    return JSON.parse(rawBody) as unknown;
  } catch {
    throw new Error("Webhook payload is not valid JSON.");
  }
}

export function assertWebhookBodySize(rawBody: string) {
  if (encoder.encode(rawBody).byteLength > WEBHOOK_MAX_BODY_BYTES) {
    throw new Error("Webhook payload is too large.");
  }
}

export function publicWebhookEvent(event: StoredWebhookEvent) {
  return {
    id: event.id,
    source: event.source,
    type: event.type,
    deliveryId: event.deliveryId,
    status: event.status,
    attempts: event.attempts,
    error: event.error,
    receivedAt: event.receivedAt,
    updatedAt: event.updatedAt,
    processedAt: event.processedAt,
    result: event.result,
  };
}
