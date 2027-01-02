import assert from "node:assert/strict";
import test from "node:test";
import {
  assertWebhookBodySize,
  canRetryWebhookEvent,
  capWebhookPayload,
  createWebhookRateLimiter,
  githubEventType,
  hmacSha256Hex,
  interpretWebhookClaim,
  internalEventType,
  isStaleWebhookProcessing,
  isTransientWebhookError,
  isWebhookEventStatus,
  isWebhookSource,
  normalizeGitHubEvent,
  normalizeInternalEvent,
  normalizeStripeEvent,
  parseJsonPayload,
  parseSignatureHeader,
  parseWebhookSource,
  publicWebhookEvent,
  resolveWorkflowAction,
  sanitizeWebhookError,
  shouldRetryWebhookAttempt,
  stripeEventType,
  timingSafeEqualText,
  verifyGitHubSignature,
  verifyHmacSignature,
  verifyInternalBearer,
  verifyInternalRequest,
  verifyInternalSignature,
  webhookClientAddress,
  webhookRetryDelayMs,
  webhookSecretsConfigured,
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_PROCESSING_STALE_MS,
} from "./webhook-events.ts";

const secret = "webhook-test-secret";
const body = JSON.stringify({ hello: "world" });

test("GitHub and internal HMAC signatures accept valid headers and reject tampering", () => {
  const digest = hmacSha256Hex(secret, body);
  assert.equal(verifyGitHubSignature(body, `sha256=${digest}`, secret), true);
  assert.equal(verifyInternalSignature(body, digest, secret), true);
  assert.equal(verifyHmacSignature(body, `sha256=${digest}`, secret), true);
  assert.equal(verifyGitHubSignature(body, `sha256=${digest}`, "other-secret"), false);
  assert.equal(verifyGitHubSignature(`${body} `, `sha256=${digest}`, secret), false);
  assert.equal(verifyGitHubSignature(body, null, secret), false);
  assert.equal(verifyGitHubSignature(body, "sha256=not-hex", secret), false);
  assert.equal(verifyGitHubSignature(body, `sha256=${digest}`, ""), false);
  assert.equal(parseSignatureHeader("sha256=abcd"), "abcd");
  assert.equal(parseSignatureHeader("ABCD"), "abcd");
  assert.equal(parseSignatureHeader("nope"), null);
  assert.equal(timingSafeEqualText("abc", "abc"), true);
  assert.equal(timingSafeEqualText("abc", "abd"), false);
  assert.equal(timingSafeEqualText("abc", "ab"), false);
});

test("internal webhooks accept HMAC or bearer secrets and fail closed without a secret", () => {
  const digest = hmacSha256Hex(secret, body);
  assert.equal(
    verifyInternalRequest({
      rawBody: body,
      signatureHeader: `sha256=${digest}`,
      authorization: null,
      secret,
    }),
    true,
  );
  assert.equal(verifyInternalBearer(`Bearer ${secret}`, secret), true);
  assert.equal(verifyInternalBearer(`Bearer wrong`, secret), false);
  assert.equal(verifyInternalBearer(null, secret), false);
  assert.equal(verifyInternalBearer(`Bearer ${secret}`, ""), false);
  assert.equal(
    verifyInternalRequest({
      rawBody: body,
      signatureHeader: null,
      authorization: `Bearer ${secret}`,
      secret,
    }),
    true,
  );
  assert.equal(
    verifyInternalRequest({
      rawBody: body,
      signatureHeader: null,
      authorization: null,
      secret: "",
    }),
    false,
  );
});

test("webhook secrets report which providers are configured", () => {
  assert.deepEqual(webhookSecretsConfigured({}), {
    github: false,
    stripe: false,
    internal: false,
  });
  assert.deepEqual(
    webhookSecretsConfigured({
      GITHUB_WEBHOOK_SECRET: "gh",
      STRIPE_WEBHOOK_SECRET: "whsec_x",
      INTERNAL_WEBHOOK_SECRET: "internal",
    }),
    { github: true, stripe: true, internal: true },
  );
});

test("provider payloads normalize into a shared event shape", () => {
  const github = normalizeGitHubEvent({
    eventName: "push",
    deliveryId: "deliv-1",
    payload: { ref: "refs/heads/main", repository: { full_name: "acme/app" } },
    receivedAt: "2026-12-27T00:00:00.000Z",
  });
  assert.equal(github.id, "github:deliv-1");
  assert.equal(github.type, "repo.push");
  assert.equal(github.source, "github");

  assert.equal(githubEventType("pull_request", {}), "repo.pull_request");
  assert.equal(githubEventType("ping", {}), "github.ping");
  assert.equal(githubEventType("repository", { action: "created" }), "repo.connected");
  assert.equal(githubEventType("installation", { action: "created" }), "repo.connected");
  assert.equal(githubEventType("installation_repositories", { action: "added" }), "repo.connected");
  assert.equal(githubEventType("issues", {}), "github.issues");
  assert.equal(githubEventType("", {}), "github.unknown");
  assert.equal(githubEventType("repository", { action: "deleted" }), "github.repository.deleted");

  const stripe = normalizeStripeEvent({
    event: { id: "evt_123", type: "invoice.paid", data: { object: {} } },
    receivedAt: "2026-12-27T00:00:00.000Z",
  });
  assert.equal(stripe.type, "stripe.invoice.paid");
  assert.equal(stripe.deliveryId, "evt_123");
  assert.equal(stripeEventType("stripe.invoice.paid"), "stripe.invoice.paid");
  assert.equal(stripeEventType(""), "stripe.unknown");

  const internal = normalizeInternalEvent({
    payload: { id: "jit-1", type: "jit.requested", subject: "user-1" },
  });
  assert.equal(internal.type, "jit.requested");
  assert.equal(internalEventType({ event: "repo.connected" }), "repo.connected");
  assert.equal(internalEventType({}), "internal.unknown");

  assert.throws(() => normalizeGitHubEvent({ eventName: "push", deliveryId: " ", payload: {} }));
  assert.throws(() => normalizeStripeEvent({ event: { type: "invoice.paid" } }));
  assert.throws(() => normalizeInternalEvent({ payload: { type: "jit.requested" } }));
});

test("workflow routing maps known events and logs unrecognized types", () => {
  assert.equal(resolveWorkflowAction("repo.connected"), "sandbox.prepare");
  assert.equal(resolveWorkflowAction("repo.push"), "scan.trigger");
  assert.equal(resolveWorkflowAction("repo.pull_request"), "pr.analyze");
  assert.equal(resolveWorkflowAction("jit.requested"), "jit.provision");
  assert.equal(resolveWorkflowAction("stripe.invoice.paid"), "billing.sync");
  assert.equal(resolveWorkflowAction("github.ping"), "log.unrecognized");
  assert.equal(parseWebhookSource("GitHub"), "github");
  assert.equal(parseWebhookSource("unknown"), null);
  assert.equal(isWebhookSource("stripe"), true);
  assert.equal(isWebhookEventStatus("failed"), true);
  assert.equal(isWebhookEventStatus("queued"), false);
});

test("idempotency claims skip processed deliveries and retry failed or stale work", () => {
  const now = Date.parse("2026-12-27T04:00:00.000Z");
  assert.equal(interpretWebhookClaim(null, now), "fresh");
  assert.equal(
    interpretWebhookClaim({ status: "processed", updatedAt: "2026-12-27T03:59:00.000Z" }, now),
    "duplicate",
  );
  assert.equal(
    interpretWebhookClaim({ status: "failed", updatedAt: "2026-12-27T03:59:00.000Z" }, now),
    "retry",
  );
  assert.equal(
    interpretWebhookClaim({ status: "received", updatedAt: "2026-12-27T03:59:00.000Z" }, now),
    "retry",
  );
  assert.equal(
    interpretWebhookClaim({ status: "processing", updatedAt: "2026-12-27T03:59:00.000Z" }, now),
    "in_progress",
  );
  assert.equal(
    interpretWebhookClaim({ status: "processing", updatedAt: "2026-12-27T03:50:00.000Z" }, now),
    "retry",
  );
  assert.equal(isStaleWebhookProcessing("2026-12-27T03:50:00.000Z", now), true);
  assert.equal(isStaleWebhookProcessing("not-a-date", now), false);
  assert.equal(WEBHOOK_PROCESSING_STALE_MS, 5 * 60 * 1000);
  assert.equal(canRetryWebhookEvent("failed"), true);
  assert.equal(canRetryWebhookEvent("processed"), false);
});

test("retry helpers use bounded exponential backoff for transient failures", () => {
  assert.equal(webhookRetryDelayMs(1), 50);
  assert.equal(webhookRetryDelayMs(2), 100);
  assert.equal(webhookRetryDelayMs(8), 1000);
  assert.equal(isTransientWebhookError(new Error("network timeout")), true);
  assert.equal(isTransientWebhookError(new Error("invalid payload")), false);
  assert.equal(shouldRetryWebhookAttempt(new Error("503 unavailable"), 1), true);
  assert.equal(shouldRetryWebhookAttempt(new Error("503 unavailable"), WEBHOOK_MAX_ATTEMPTS), false);
  assert.equal(shouldRetryWebhookAttempt(new Error("bad request"), 1), false);
});

test("webhook rate limiter is bounded and resets after the window", () => {
  const limiter = createWebhookRateLimiter({ limit: 2, windowMs: 1_000, maxKeys: 2 });
  assert.equal(limiter.check("a", 1_000).allowed, true);
  assert.equal(limiter.check("a", 1_100).allowed, true);
  const blocked = limiter.check("a", 1_200);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.equal(limiter.check("a", 2_100).allowed, true);
  limiter.check("b", 2_100);
  limiter.check("c", 2_100);
  assert.ok(limiter.size() <= 2);
  limiter.reset();
  assert.equal(limiter.size(), 0);
});

test("payload helpers reject oversized or invalid bodies and hide bulky stored payloads", () => {
  assert.throws(() => parseJsonPayload(""), /empty/);
  assert.throws(() => parseJsonPayload("{"), /valid JSON/);
  assert.deepEqual(parseJsonPayload('{"ok":true}'), { ok: true });
  assert.doesNotThrow(() => assertWebhookBodySize("{}"));
  assert.throws(() => assertWebhookBodySize("x".repeat(1_048_577)), /too large/);
  const huge = { blob: "n".repeat(300_000) };
  assert.equal(capWebhookPayload({ ok: true }).ok, true);
  assert.equal(capWebhookPayload(huge).truncated, true);
  assert.equal(sanitizeWebhookError(new Error("  boom  ")), "boom");
  assert.equal(sanitizeWebhookError("nope"), "Webhook processing failed.");
  assert.equal(
    webhookClientAddress(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" })),
    "203.0.113.9",
  );
  const publicEvent = publicWebhookEvent({
    id: "github:1",
    source: "github",
    type: "repo.push",
    deliveryId: "1",
    receivedAt: "2026-12-27T00:00:00.000Z",
    payload: { secret: true },
    status: "processed",
    attempts: 1,
    error: null,
    result: { action: "scan.trigger" },
    updatedAt: "2026-12-27T00:00:01.000Z",
    processedAt: "2026-12-27T00:00:01.000Z",
  });
  assert.equal("payload" in publicEvent, false);
  assert.equal(publicEvent.status, "processed");
});
