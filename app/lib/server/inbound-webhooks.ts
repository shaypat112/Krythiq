import "server-only";

import Stripe from "stripe";
import { getStripeConfig, getStripeWebhookVerifier } from "@/app/lib/stripe";
import {
  assertWebhookBodySize,
  canRetryWebhookEvent,
  capWebhookPayload,
  createWebhookRateLimiter,
  interpretWebhookClaim,
  isWebhookEventStatus,
  normalizeGitHubEvent,
  normalizeInternalEvent,
  normalizeStripeEvent,
  parseJsonPayload,
  parseWebhookSource,
  publicWebhookEvent,
  readWebhookSecret,
  resolveWorkflowAction,
  sanitizeWebhookError,
  shouldRetryWebhookAttempt,
  verifyGitHubSignature,
  verifyInternalRequest,
  webhookClientAddress,
  webhookRetryDelayMs,
  WEBHOOK_MAX_ATTEMPTS,
  type NormalizedWebhookEvent,
  type StoredWebhookEvent,
  type WebhookEventStatus,
  type WebhookSource,
  type WorkflowAction,
} from "@/app/lib/webhook-events";
import { adminSupabaseFetch } from "@/app/lib/server/admin";
import { logServerError, logServerInfo, logServerWarn } from "@/app/lib/server/logger";
import { getWorkspaceSandboxProvider } from "@/app/lib/server/workspace-sandbox";
import {
  claimStripeWebhookEvent,
  markStripeWebhookEventFailed,
  markStripeWebhookEventProcessed,
  processStripeEvent,
} from "@/app/lib/server/stripe-billing";
import { stripeWebhookRequiresIdempotency } from "@/app/lib/stripe-webhook";

const TABLE = "inbound_webhook_events";
const LIST_LIMIT = 50;

type MemoryStore = Map<string, StoredWebhookEvent>;

const memoryStore: MemoryStore = new Map();
const rateLimiter = createWebhookRateLimiter();

let sleepImpl = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
let nowImpl = () => Date.now();
let forceMemoryStore = false;
let dispatchImpl = dispatchWebhookWorkflow;

export type IngestResult = {
  status: number;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
};

export type WorkflowResult = {
  action: WorkflowAction;
  handled: boolean;
  details: Record<string, unknown>;
};

function cloneEvent(event: StoredWebhookEvent): StoredWebhookEvent {
  return {
    ...event,
    payload: { ...event.payload },
    result: event.result ? { ...event.result } : null,
  };
}

function serviceRoleConfigured() {
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) && !forceMemoryStore;
}

function isMissingTable(status: number, body: string) {
  return (
    status === 404 ||
    status === 406 ||
    /inbound_webhook_events/i.test(body) && /does not exist|Could not find/i.test(body)
  );
}

function rowToEvent(row: Record<string, unknown>): StoredWebhookEvent | null {
  const id = typeof row.id === "string" ? row.id : "";
  const source = parseWebhookSource(row.source);
  const type = typeof row.event_type === "string" ? row.event_type : "";
  const deliveryId = typeof row.delivery_id === "string" ? row.delivery_id : "";
  const status = isWebhookEventStatus(row.status) ? row.status : null;
  if (!id || !source || !type || !deliveryId || !status) return null;
  return {
    id,
    source,
    type,
    deliveryId,
    receivedAt: typeof row.received_at === "string" ? row.received_at : new Date().toISOString(),
    payload:
      row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
        ? (row.payload as Record<string, unknown>)
        : {},
    status,
    attempts: typeof row.attempts === "number" ? row.attempts : 0,
    error: typeof row.error === "string" ? row.error : null,
    result:
      row.result && typeof row.result === "object" && !Array.isArray(row.result)
        ? (row.result as Record<string, unknown>)
        : null,
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : new Date().toISOString(),
    processedAt: typeof row.processed_at === "string" ? row.processed_at : null,
  };
}

function eventToRow(event: StoredWebhookEvent) {
  return {
    id: event.id,
    source: event.source,
    event_type: event.type,
    delivery_id: event.deliveryId,
    status: event.status,
    attempts: event.attempts,
    error: event.error,
    payload: event.payload,
    result: event.result,
    received_at: event.receivedAt,
    updated_at: event.updatedAt,
    processed_at: event.processedAt,
  };
}

async function readSupabaseEvent(id: string) {
  const response = await adminSupabaseFetch(
    `${TABLE}?id=eq.${encodeURIComponent(id)}&select=*&limit=1`,
  );
  const body = await response.text();
  if (isMissingTable(response.status, body)) return { missingTable: true as const, event: null };
  if (!response.ok) throw new Error("Unable to read webhook event.");
  const rows = body ? (JSON.parse(body) as unknown) : [];
  const row = Array.isArray(rows) ? rows[0] : null;
  return {
    missingTable: false as const,
    event: row && typeof row === "object" ? rowToEvent(row as Record<string, unknown>) : null,
  };
}

async function writeSupabaseEvent(event: StoredWebhookEvent, insert: boolean) {
  const response = await adminSupabaseFetch(
    insert ? `${TABLE}?on_conflict=id` : `${TABLE}?id=eq.${encodeURIComponent(event.id)}`,
    {
      method: insert ? "POST" : "PATCH",
      headers: {
        Prefer: insert
          ? "resolution=ignore-duplicates,return=representation"
          : "return=representation",
      },
      body: JSON.stringify(eventToRow(event)),
    },
  );
  const body = await response.text();
  if (isMissingTable(response.status, body)) return { missingTable: true as const, event: null };
  if (!response.ok) throw new Error("Unable to persist webhook event.");
  const rows = body ? (JSON.parse(body) as unknown) : [];
  const row = Array.isArray(rows) ? rows[0] : null;
  return {
    missingTable: false as const,
    event: row && typeof row === "object" ? rowToEvent(row as Record<string, unknown>) : event,
  };
}

async function listSupabaseEvents(limit: number, status?: WebhookEventStatus) {
  const statusFilter = status ? `&status=eq.${encodeURIComponent(status)}` : "";
  const response = await adminSupabaseFetch(
    `${TABLE}?select=*${statusFilter}&order=received_at.desc&limit=${limit}`,
  );
  const body = await response.text();
  if (isMissingTable(response.status, body)) return { missingTable: true as const, events: [] };
  if (!response.ok) throw new Error("Unable to list webhook events.");
  const rows = body ? (JSON.parse(body) as unknown) : [];
  const events = Array.isArray(rows)
    ? rows
        .map((row) =>
          row && typeof row === "object" ? rowToEvent(row as Record<string, unknown>) : null,
        )
        .filter((event): event is StoredWebhookEvent => Boolean(event))
    : [];
  return { missingTable: false as const, events };
}

async function loadEvent(id: string) {
  if (serviceRoleConfigured()) {
    try {
      const stored = await readSupabaseEvent(id);
      if (!stored.missingTable) return stored.event;
      logServerWarn("webhook.store.table_missing", { table: TABLE });
    } catch (error) {
      logServerError("webhook.store.read_failed", error, { eventId: id });
    }
  }
  const memory = memoryStore.get(id);
  return memory ? cloneEvent(memory) : null;
}

async function saveEvent(event: StoredWebhookEvent, insert = false) {
  memoryStore.set(event.id, cloneEvent(event));
  if (!serviceRoleConfigured()) return event;
  try {
    const stored = await writeSupabaseEvent(event, insert);
    if (stored.missingTable) {
      logServerWarn("webhook.store.table_missing", { table: TABLE });
    }
  } catch (error) {
    logServerError("webhook.store.write_failed", error, { eventId: event.id });
  }
  return event;
}

export async function listWebhookEvents(options?: {
  limit?: number;
  status?: WebhookEventStatus;
}) {
  const limit = Math.min(LIST_LIMIT, Math.max(1, options?.limit ?? LIST_LIMIT));
  if (serviceRoleConfigured()) {
    try {
      const stored = await listSupabaseEvents(limit, options?.status);
      if (!stored.missingTable) return stored.events.map(publicWebhookEvent);
      logServerWarn("webhook.store.table_missing", { table: TABLE });
    } catch (error) {
      logServerError("webhook.store.list_failed", error);
    }
  }
  return [...memoryStore.values()]
    .filter((event) => (options?.status ? event.status === options.status : true))
    .sort((left, right) => right.receivedAt.localeCompare(left.receivedAt))
    .slice(0, limit)
    .map(publicWebhookEvent);
}

function repositoryFromPayload(payload: Record<string, unknown>) {
  const repository = payload.repository;
  if (repository && typeof repository === "object") {
    const record = repository as Record<string, unknown>;
    const fullName = typeof record.full_name === "string" ? record.full_name : "";
    const htmlUrl = typeof record.html_url === "string" ? record.html_url : "";
    const cloneUrl = typeof record.clone_url === "string" ? record.clone_url : "";
    return {
      fullName,
      url: htmlUrl || cloneUrl || (fullName ? `https://github.com/${fullName}` : ""),
    };
  }
  const repoUrl =
    typeof payload.repoUrl === "string"
      ? payload.repoUrl
      : typeof payload.repository_url === "string"
        ? payload.repository_url
        : "";
  return { fullName: "", url: repoUrl };
}

export async function dispatchWebhookWorkflow(
  event: NormalizedWebhookEvent,
): Promise<WorkflowResult> {
  const action = resolveWorkflowAction(event.type);
  const repository = repositoryFromPayload(event.payload);

  switch (action) {
    case "sandbox.prepare": {
      const provider = getWorkspaceSandboxProvider();
      logServerInfo("webhook.workflow.sandbox_prepare", {
        eventId: event.id,
        repository: repository.fullName || repository.url || null,
        sandboxAvailable: provider.available,
      });
      return {
        action,
        handled: true,
        details: {
          repository: repository.fullName || repository.url || null,
          sandboxAvailable: provider.available,
          registered: true,
        },
      };
    }
    case "scan.trigger": {
      logServerInfo("webhook.workflow.scan_trigger", {
        eventId: event.id,
        repository: repository.fullName || repository.url || null,
        ref: typeof event.payload.ref === "string" ? event.payload.ref : null,
      });
      return {
        action,
        handled: true,
        details: {
          repository: repository.fullName || repository.url || null,
          repoUrl: repository.url || null,
          ref: typeof event.payload.ref === "string" ? event.payload.ref : null,
          after: typeof event.payload.after === "string" ? event.payload.after : null,
          queued: true,
        },
      };
    }
    case "pr.analyze": {
      const pullRequest =
        event.payload.pull_request && typeof event.payload.pull_request === "object"
          ? (event.payload.pull_request as Record<string, unknown>)
          : {};
      logServerInfo("webhook.workflow.pr_analyze", {
        eventId: event.id,
        repository: repository.fullName || repository.url || null,
        pullRequest: typeof pullRequest.number === "number" ? pullRequest.number : null,
      });
      return {
        action,
        handled: true,
        details: {
          repository: repository.fullName || repository.url || null,
          pullRequest: typeof pullRequest.number === "number" ? pullRequest.number : null,
          action: typeof event.payload.action === "string" ? event.payload.action : null,
          queued: true,
        },
      };
    }
    case "jit.provision": {
      logServerInfo("webhook.workflow.jit_provision", {
        eventId: event.id,
        subject: typeof event.payload.subject === "string" ? event.payload.subject : null,
      });
      return {
        action,
        handled: true,
        details: {
          subject: typeof event.payload.subject === "string" ? event.payload.subject : null,
          resource: typeof event.payload.resource === "string" ? event.payload.resource : null,
          ttlSeconds:
            typeof event.payload.ttlSeconds === "number" ? event.payload.ttlSeconds : 3600,
          status: "recorded",
        },
      };
    }
    case "billing.sync": {
      logServerInfo("webhook.workflow.billing_sync", {
        eventId: event.id,
        source: event.source,
      });
      return {
        action,
        handled: true,
        details: {
          synced: event.source === "stripe",
          eventType: event.type,
        },
      };
    }
    default: {
      logServerInfo("webhook.workflow.unrecognized", {
        eventId: event.id,
        source: event.source,
        type: event.type,
      });
      return {
        action: "log.unrecognized",
        handled: true,
        details: { logged: true, type: event.type },
      };
    }
  }
}

async function processClaimedEvent(event: StoredWebhookEvent) {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= WEBHOOK_MAX_ATTEMPTS; attempt += 1) {
    event.attempts = attempt;
    event.status = "processing";
    event.updatedAt = new Date(nowImpl()).toISOString();
    event.error = null;
    await saveEvent(event);
    try {
      if (event.source === "stripe") {
        await processStripeBilling(event.payload as unknown as Stripe.Event);
      }
      const result = await dispatchImpl(event);
      event.status = "processed";
      event.result = result;
      event.error = null;
      event.processedAt = new Date(nowImpl()).toISOString();
      event.updatedAt = event.processedAt;
      await saveEvent(event);
      logServerInfo("webhook.event.processed", {
        eventId: event.id,
        source: event.source,
        type: event.type,
        attempts: event.attempts,
      });
      return event;
    } catch (error) {
      lastError = error;
      event.error = sanitizeWebhookError(error);
      event.updatedAt = new Date(nowImpl()).toISOString();
      if (shouldRetryWebhookAttempt(error, attempt)) {
        logServerWarn("webhook.event.retry", {
          eventId: event.id,
          attempt,
          error: event.error,
        });
        await saveEvent(event);
        await sleepImpl(webhookRetryDelayMs(attempt));
        continue;
      }
      break;
    }
  }

  event.status = "failed";
  event.error = sanitizeWebhookError(lastError);
  event.updatedAt = new Date(nowImpl()).toISOString();
  await saveEvent(event);
  logServerError("webhook.event.failed", lastError, {
    eventId: event.id,
    source: event.source,
    type: event.type,
    attempts: event.attempts,
  });
  throw lastError instanceof Error ? lastError : new Error(event.error);
}

export async function processNormalizedWebhookEvent(normalized: NormalizedWebhookEvent) {
  const existing = await loadEvent(normalized.id);
  const decision = interpretWebhookClaim(existing, nowImpl());
  if (decision === "duplicate") {
    return { decision, event: existing! };
  }
  if (decision === "in_progress") {
    return { decision, event: existing! };
  }

  const now = new Date(nowImpl()).toISOString();
  const event: StoredWebhookEvent = existing
    ? {
        ...existing,
        type: normalized.type,
        payload: capWebhookPayload(normalized.payload),
        status: "received",
        error: null,
        updatedAt: now,
      }
    : {
        ...normalized,
        payload: capWebhookPayload(normalized.payload),
        status: "received",
        attempts: 0,
        error: null,
        result: null,
        updatedAt: now,
        processedAt: null,
      };

  await saveEvent(event, !existing);
  logServerInfo("webhook.event.received", {
    eventId: event.id,
    source: event.source,
    type: event.type,
    deliveryId: event.deliveryId,
  });

  const processed = await processClaimedEvent(event);
  return { decision: decision === "retry" ? "retry" : "fresh", event: processed };
}

export async function retryWebhookEvent(id: string) {
  const existing = await loadEvent(id);
  if (!existing) return { status: 404 as const, error: "Webhook event not found." };
  if (!canRetryWebhookEvent(existing.status)) {
    return { status: 409 as const, error: "Only failed webhook events can be retried." };
  }
  try {
    const processed = await processClaimedEvent({
      ...existing,
      status: "received",
      error: null,
    });
    return { status: 200 as const, event: publicWebhookEvent(processed) };
  } catch (error) {
    const failed = await loadEvent(id);
    return {
      status: 500 as const,
      error: sanitizeWebhookError(error),
      event: failed ? publicWebhookEvent(failed) : null,
    };
  }
}

function rateLimitResponse(headers: Headers): IngestResult | null {
  const key = webhookClientAddress(headers);
  const result = rateLimiter.check(key, nowImpl());
  if (result.allowed) return null;
  return {
    status: 429,
    body: { error: "Too many webhook requests. Please retry later." },
    headers: {
      "Retry-After": String(result.retryAfter),
      "X-RateLimit-Limit": String(result.limit),
      "X-RateLimit-Remaining": "0",
    },
  };
}

async function verifyAndNormalize(options: {
  source: WebhookSource;
  rawBody: string;
  headers: Headers;
}): Promise<
  | { ok: true; event: NormalizedWebhookEvent; stripeEvent?: Stripe.Event }
  | { ok: false; result: IngestResult }
> {
  if (options.source === "github") {
    const secret = readWebhookSecret(process.env, "GITHUB_WEBHOOK_SECRET");
    if (!secret) {
      return {
        ok: false,
        result: { status: 503, body: { error: "GitHub webhook secret is not configured." } },
      };
    }
    if (
      !verifyGitHubSignature(
        options.rawBody,
        options.headers.get("x-hub-signature-256"),
        secret,
      )
    ) {
      return {
        ok: false,
        result: { status: 401, body: { error: "Webhook signature verification failed." } },
      };
    }
    const deliveryId = options.headers.get("x-github-delivery")?.trim() ?? "";
    const eventName = options.headers.get("x-github-event")?.trim() ?? "";
    if (!deliveryId || !eventName) {
      return {
        ok: false,
        result: { status: 400, body: { error: "Missing GitHub webhook headers." } },
      };
    }
    try {
      return {
        ok: true,
        event: normalizeGitHubEvent({
          eventName,
          deliveryId,
          payload: parseJsonPayload(options.rawBody),
        }),
      };
    } catch (error) {
      return {
        ok: false,
        result: { status: 400, body: { error: sanitizeWebhookError(error) } },
      };
    }
  }

  if (options.source === "internal") {
    const secret = readWebhookSecret(process.env, "INTERNAL_WEBHOOK_SECRET");
    if (!secret) {
      return {
        ok: false,
        result: { status: 503, body: { error: "Internal webhook secret is not configured." } },
      };
    }
    if (
      !verifyInternalRequest({
        rawBody: options.rawBody,
        signatureHeader: options.headers.get("x-krythiq-webhook-signature"),
        authorization: options.headers.get("authorization"),
        secret,
      })
    ) {
      return {
        ok: false,
        result: { status: 401, body: { error: "Webhook signature verification failed." } },
      };
    }
    try {
      return {
        ok: true,
        event: normalizeInternalEvent({
          payload: parseJsonPayload(options.rawBody),
          deliveryId: options.headers.get("x-krythiq-delivery-id"),
        }),
      };
    } catch (error) {
      return {
        ok: false,
        result: { status: 400, body: { error: sanitizeWebhookError(error) } },
      };
    }
  }

  const config = getStripeConfig();
  const signature = options.headers.get("stripe-signature");
  if (!signature || !config.webhookSecret) {
    return {
      ok: false,
      result: { status: 400, body: { error: "Missing Stripe signature." } },
    };
  }
  if (!config.secretKey) {
    return {
      ok: false,
      result: { status: 503, body: { error: "Stripe is not configured." } },
    };
  }

  let stripeEvent: Stripe.Event;
  try {
    stripeEvent = getStripeWebhookVerifier().webhooks.constructEvent(
      options.rawBody,
      signature,
      config.webhookSecret,
    );
  } catch (error) {
    logServerError("webhook.stripe.signature_invalid", error);
    return {
      ok: false,
      result: { status: 400, body: { error: "Webhook signature verification failed." } },
    };
  }

  const expectedLiveMode = config.mode === "live";
  if (stripeEvent.livemode !== expectedLiveMode) {
    return {
      ok: false,
      result: {
        status: 400,
        body: { error: "Stripe event mode does not match the configured keys." },
      },
    };
  }

  return {
    ok: true,
    event: normalizeStripeEvent({ event: stripeEvent }),
    stripeEvent,
  };
}

async function processStripeBilling(stripeEvent: Stripe.Event) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || forceMemoryStore) {
    return;
  }
  const claim = await claimStripeWebhookEvent(stripeEvent);
  if (claim === "duplicate") return;
  if (claim === "in_progress") {
    throw new Error("Webhook event is already being processed.");
  }
  if (claim === "unavailable" && stripeWebhookRequiresIdempotency()) {
    throw new Error("Webhook idempotency storage is required.");
  }
  try {
    await processStripeEvent(stripeEvent);
  } catch (error) {
    if (claim === "fresh") await markStripeWebhookEventFailed(stripeEvent);
    throw error;
  }
  if (claim === "fresh") await markStripeWebhookEventProcessed(stripeEvent);
}

export async function ingestWebhookRequest(options: {
  source: unknown;
  rawBody: string;
  headers: Headers;
}): Promise<IngestResult> {
  const limited = rateLimitResponse(options.headers);
  if (limited) return limited;

  const source = parseWebhookSource(options.source);
  if (!source) {
    return { status: 404, body: { error: "Unknown webhook source." } };
  }

  try {
    assertWebhookBodySize(options.rawBody);
  } catch (error) {
    return { status: 400, body: { error: sanitizeWebhookError(error) } };
  }

  const verified = await verifyAndNormalize({
    source,
    rawBody: options.rawBody,
    headers: options.headers,
  });
  if (!verified.ok) return verified.result;

  try {
    const processed = await processNormalizedWebhookEvent(verified.event);
    if (processed.decision === "duplicate") {
      return {
        status: 200,
        body: {
          received: true,
          duplicate: true,
          id: processed.event.id,
          status: processed.event.status,
        },
      };
    }
    if (processed.decision === "in_progress") {
      return {
        status: 409,
        body: { error: "Webhook event is already being processed." },
      };
    }
    return {
      status: 200,
      body: {
        received: true,
        id: processed.event.id,
        type: processed.event.type,
        status: processed.event.status,
      },
    };
  } catch (error) {
    logServerError("webhook.ingest.failed", error, {
      source,
      type: verified.event.type,
      deliveryId: verified.event.deliveryId,
    });
    return { status: 500, body: { error: "Webhook handler failed." } };
  }
}

export function resetInboundWebhookStateForTests() {
  memoryStore.clear();
  rateLimiter.reset();
  forceMemoryStore = true;
  sleepImpl = async () => {};
  nowImpl = () => Date.now();
  dispatchImpl = dispatchWebhookWorkflow;
}

export function setInboundWebhookTestHooks(hooks: {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  forceMemoryStore?: boolean;
  dispatch?: typeof dispatchWebhookWorkflow;
}) {
  if (hooks.sleep) sleepImpl = hooks.sleep;
  if (hooks.now) nowImpl = hooks.now;
  if (typeof hooks.forceMemoryStore === "boolean") {
    forceMemoryStore = hooks.forceMemoryStore;
  }
  if (hooks.dispatch) dispatchImpl = hooks.dispatch;
}
