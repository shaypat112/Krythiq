import "server-only";

import Stripe from "stripe";
import { getConfiguredTokenPack, isTokenPackId } from "@/app/lib/token-packs";
import { getStripeClient, getStripeConfig } from "@/app/lib/stripe";
import { isConfiguredSubscriptionPrice } from "@/app/lib/billing-plans";
import {
  interpretExistingStripeWebhookEvent,
  interpretStripeWebhookInsert,
  isMissingStripeWebhookColumn,
  isMissingStripeWebhookEventsTable,
  STRIPE_WEBHOOK_PROCESSING_STALE_MS,
  stripeWebhookRequiresIdempotency,
} from "@/app/lib/stripe-webhook";
import { adminSupabaseFetch } from "@/app/lib/server/admin";
import { createNotification } from "@/app/lib/server/notifications";
import { getSupabaseEnv } from "@/app/lib/server/supabaseRest";
import { logServerError, logServerInfo, logServerWarn } from "@/app/lib/server/logger";

type BillingSyncPayload = {
  user_id: string;
  stripe_customer_id: string;
  stripe_subscription_id: string | null;
  status: string;
  price_id: string | null;
  current_period_end: string | null;
  updated_at: string;
};

function customerIdOf(value: string | Stripe.Customer | Stripe.DeletedCustomer | null) {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

function subscriptionIdOf(value: string | Stripe.Subscription | null) {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

export function subscriptionPeriodEnd(subscription: Stripe.Subscription) {
  const itemEnd = subscription.items.data[0]?.current_period_end;
  if (typeof itemEnd === "number") {
    return new Date(itemEnd * 1000).toISOString();
  }
  const legacyEnd = (subscription as Stripe.Subscription & { current_period_end?: number }).current_period_end;
  return typeof legacyEnd === "number" ? new Date(legacyEnd * 1000).toISOString() : null;
}

async function notifyBillingUpdate(userId: string | null, message: string) {
  if (!userId) return;
  const env = getSupabaseEnv();
  await createNotification({
    env,
    accessToken: "",
    userId,
    type: "billing.updated",
    data: { message, href: "/settings?section=billing" },
    useServiceRole: true,
  });
}

async function resolveUserId(customerId: string, fallback?: string | null) {
  if (fallback) return fallback;
  const stripe = getStripeClient();
  const customer = await stripe.customers.retrieve(customerId);
  if (customer.deleted) return null;
  return customer.metadata.user_id ?? null;
}

export async function upsertBillingState(payload: BillingSyncPayload) {
  if (!payload.user_id) {
    throw new Error("Stripe customer is missing a Krythiq user identifier.");
  }
  const response = await adminSupabaseFetch("billing_customers?on_conflict=user_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error("Unable to synchronize billing state.");
  }
}

export async function syncSubscriptionRecord(
  subscription: Stripe.Subscription,
  fallbackUserId?: string | null,
) {
  const customerId = customerIdOf(subscription.customer);
  if (!customerId) {
    throw new Error("Stripe subscription is missing a customer.");
  }
  const userId = await resolveUserId(customerId, subscription.metadata.user_id ?? fallbackUserId);
  if (!userId) {
    throw new Error("Stripe customer is missing a Krythiq user identifier.");
  }

  const priceId = subscription.items.data[0]?.price?.id ?? null;
  const prices = getStripeConfig();
  if (priceId && !isConfiguredSubscriptionPrice(priceId, prices) && (prices.pricePro || prices.priceTeam || prices.priceMax)) {
    logServerInfo("stripe.subscription.unrecognized_price", { priceId, subscriptionId: subscription.id });
  }

  await upsertBillingState({
    user_id: userId,
    stripe_customer_id: customerId,
    stripe_subscription_id: subscription.id,
    status: subscription.status,
    price_id: priceId,
    current_period_end: subscriptionPeriodEnd(subscription),
    updated_at: new Date().toISOString(),
  });

  return { userId, status: subscription.status, priceId };
}

export async function syncSubscriptionById(subscriptionId: string, fallbackUserId?: string | null) {
  const stripe = getStripeClient();
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  return syncSubscriptionRecord(subscription, fallbackUserId);
}

async function fulfillTokenPurchase(session: Stripe.Checkout.Session, notify = true) {
  if (session.mode !== "payment") return;
  if (session.payment_status !== "paid") return;

  const userId = session.metadata?.user_id;
  const packId = session.metadata?.pack_id;
  if (!userId || !isTokenPackId(packId) || session.metadata?.kind !== "token_purchase") {
    throw new Error("Token purchase metadata is invalid.");
  }

  const pack = getConfiguredTokenPack(packId);
  if (!pack) throw new Error("Token purchase pack is not configured.");

  const stripe = getStripeClient();
  const [lineItems, price] = await Promise.all([
    stripe.checkout.sessions.listLineItems(session.id, { limit: 10 }),
    stripe.prices.retrieve(pack.priceId),
  ]);
  if (
    lineItems.data.length !== 1 ||
    lineItems.data[0]?.price?.id !== pack.priceId ||
    lineItems.data[0]?.quantity !== 1
  ) {
    throw new Error("Token purchase line item did not match the configured pack.");
  }
  if (
    price.unit_amount === null ||
    session.amount_total !== price.unit_amount ||
    (session.currency && price.currency && session.currency !== price.currency)
  ) {
    throw new Error("Token purchase amount did not match the configured pack.");
  }

  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id ?? "";
  const response = await adminSupabaseFetch("rpc/credit_token_purchase", {
    method: "POST",
    body: JSON.stringify({
      target_user_id: userId,
      checkout_session_id: session.id,
      payment_intent_id: paymentIntentId,
      purchased_pack_id: pack.id,
      purchased_tokens: pack.tokens,
      paid_amount: session.amount_total ?? 0,
      paid_currency: session.currency ?? "",
    }),
  });
  if (!response.ok) throw new Error("Unable to credit token purchase.");
  if (notify) {
    await notifyBillingUpdate(userId, `${pack.tokens.toLocaleString()} purchased Tokens were added to your account.`);
  }
}

async function handleCheckoutSession(session: Stripe.Checkout.Session, notify = true) {
  if (session.metadata?.kind === "token_purchase") {
    await fulfillTokenPurchase(session, notify);
    return;
  }

  const subscriptionId = subscriptionIdOf(session.subscription);
  if (!subscriptionId) return;
  const synced = await syncSubscriptionById(subscriptionId, session.metadata?.user_id);
  if (notify && (synced.status === "active" || synced.status === "trialing")) {
    await notifyBillingUpdate(synced.userId, "Your Krythiq subscription is active.");
  }
}

async function handleInvoice(invoice: Stripe.Invoice) {
  const subscription = invoice.parent?.subscription_details?.subscription ?? null;
  const subscriptionId = typeof subscription === "string" ? subscription : subscription?.id ?? null;
  if (!subscriptionId) return;
  const synced = await syncSubscriptionById(subscriptionId);
  if (invoice.status === "open" && invoice.attempted) {
    await notifyBillingUpdate(synced.userId, "A Krythiq subscription payment needs attention.");
  }
}

export async function processStripeEvent(event: Stripe.Event) {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      await handleCheckoutSession(event.data.object as Stripe.Checkout.Session);
      break;
    }
    case "checkout.session.async_payment_failed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const userId = session.metadata?.user_id ?? null;
      await notifyBillingUpdate(userId, "A Krythiq payment did not complete. You can retry checkout.");
      break;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const subscription = event.data.object as Stripe.Subscription;
      const synced = await syncSubscriptionById(subscription.id, subscription.metadata.user_id);
      await notifyBillingUpdate(
        synced.userId,
        `Your Krythiq subscription status changed to ${synced.status.replaceAll("_", " ")}.`,
      );
      break;
    }
    case "invoice.paid":
    case "invoice.payment_failed":
    case "invoice.payment_action_required": {
      await handleInvoice(event.data.object as Stripe.Invoice);
      break;
    }
    default:
      break;
  }
}

type StripeWebhookClaimResult = "fresh" | "duplicate" | "in_progress" | "unavailable";

type StripeWebhookEventRow = {
  event_id?: unknown;
  status?: unknown;
  claimed_at?: unknown;
};

async function readResponseBody(response: Response) {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

function parseJsonBody(body: string) {
  if (!body.trim()) return [];
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

function webhookEventFilter(eventId: string) {
  return `stripe_webhook_events?event_id=eq.${encodeURIComponent(eventId)}`;
}

function missingTableClaim(event: Stripe.Event): StripeWebhookClaimResult {
  logServerWarn("stripe.webhook.idempotency_table_missing", {
    eventId: event.id,
    required: stripeWebhookRequiresIdempotency(),
  });
  return "unavailable";
}

async function insertWebhookEvent(payload: Record<string, string | null>) {
  return adminSupabaseFetch("stripe_webhook_events?on_conflict=event_id", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify(payload),
  });
}

async function claimLegacyStripeWebhookEvent(event: Stripe.Event): Promise<StripeWebhookClaimResult> {
  const claimedAt = new Date().toISOString();
  const insert = await insertWebhookEvent({
    event_id: event.id,
    event_type: event.type,
    processed_at: claimedAt,
  });
  const body = await readResponseBody(insert);
  if (isMissingStripeWebhookEventsTable(insert.status)) {
    return missingTableClaim(event);
  }
  const interpreted = interpretStripeWebhookInsert(insert.status, parseJsonBody(body));
  if (interpreted === "claimed") return "fresh";
  if (interpreted === "unavailable") return missingTableClaim(event);
  if (interpreted === "conflict") return "duplicate";
  throw new Error("Unable to claim Stripe webhook event.");
}

async function readExistingWebhookEvent(eventId: string) {
  const full = await adminSupabaseFetch(
    `${webhookEventFilter(eventId)}&select=event_id,status,claimed_at,processed_at&limit=1`,
  );
  const fullBody = await readResponseBody(full);
  if (isMissingStripeWebhookEventsTable(full.status)) {
    return { unavailable: true as const, row: null };
  }
  if (!full.ok && isMissingStripeWebhookColumn(full.status, fullBody)) {
    const legacy = await adminSupabaseFetch(
      `${webhookEventFilter(eventId)}&select=event_id&limit=1`,
    );
    const legacyBody = await readResponseBody(legacy);
    if (isMissingStripeWebhookEventsTable(legacy.status)) {
      return { unavailable: true as const, row: null };
    }
    if (!legacy.ok) {
      throw new Error("Unable to read Stripe webhook idempotency state.");
    }
    const rows = parseJsonBody(legacyBody);
    const row = Array.isArray(rows) ? rows[0] ?? null : null;
    return { unavailable: false as const, row };
  }
  if (!full.ok) {
    throw new Error("Unable to read Stripe webhook idempotency state.");
  }
  const rows = parseJsonBody(fullBody);
  const row = Array.isArray(rows) ? rows[0] ?? null : null;
  return { unavailable: false as const, row };
}

async function reclaimWebhookEvent(
  event: Stripe.Event,
  filter: string,
): Promise<StripeWebhookClaimResult> {
  const now = new Date().toISOString();
  const response = await adminSupabaseFetch(`${webhookEventFilter(event.id)}&${filter}`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      status: "processing",
      claimed_at: now,
      updated_at: now,
      event_type: event.type,
    }),
  });
  const body = await readResponseBody(response);
  if (isMissingStripeWebhookEventsTable(response.status)) {
    return missingTableClaim(event);
  }
  if (!response.ok) {
    throw new Error("Unable to reclaim Stripe webhook event.");
  }
  const rows = parseJsonBody(body);
  if (Array.isArray(rows) && rows[0] && typeof rows[0] === "object" && (rows[0] as StripeWebhookEventRow).event_id) {
    return "fresh";
  }

  const existing = await readExistingWebhookEvent(event.id);
  if (existing.unavailable) return missingTableClaim(event);
  const decision = interpretExistingStripeWebhookEvent(existing.row);
  if (decision === "duplicate") return "duplicate";
  if (decision === "in_progress" || decision === "retry") return "in_progress";
  throw new Error("Unable to reclaim Stripe webhook event.");
}

async function resolveExistingWebhookClaim(
  event: Stripe.Event,
  attempt: number,
): Promise<StripeWebhookClaimResult> {
  const existing = await readExistingWebhookEvent(event.id);
  if (existing.unavailable) return missingTableClaim(event);
  if (!existing.row) {
    // The conflicting row disappeared between insert and lookup; try once more.
    if (attempt >= 1) {
      throw new Error("Unable to claim Stripe webhook event.");
    }
    return claimStripeWebhookEvent(event, attempt + 1);
  }

  const decision = interpretExistingStripeWebhookEvent(existing.row);
  if (decision === "duplicate") return "duplicate";
  if (decision === "in_progress") return "in_progress";
  if (decision === "error") {
    throw new Error("Unable to read Stripe webhook idempotency state.");
  }

  const status = (existing.row as StripeWebhookEventRow).status;
  if (status === "failed") {
    return reclaimWebhookEvent(event, "status=eq.failed");
  }

  const cutoff = new Date(Date.now() - STRIPE_WEBHOOK_PROCESSING_STALE_MS).toISOString();
  return reclaimWebhookEvent(
    event,
    `status=eq.processing&claimed_at=lt.${encodeURIComponent(cutoff)}`,
  );
}

export async function claimStripeWebhookEvent(
  event: Stripe.Event,
  attempt = 0,
): Promise<StripeWebhookClaimResult> {
  const now = new Date().toISOString();
  const insert = await insertWebhookEvent({
    event_id: event.id,
    event_type: event.type,
    status: "processing",
    claimed_at: now,
    updated_at: now,
  });
  const body = await readResponseBody(insert);
  if (isMissingStripeWebhookEventsTable(insert.status)) {
    return missingTableClaim(event);
  }
  if (!insert.ok && isMissingStripeWebhookColumn(insert.status, body)) {
    return claimLegacyStripeWebhookEvent(event);
  }

  const interpreted = interpretStripeWebhookInsert(insert.status, parseJsonBody(body));
  if (interpreted === "claimed") return "fresh";
  if (interpreted === "unavailable") return missingTableClaim(event);
  if (interpreted === "conflict") return resolveExistingWebhookClaim(event, attempt);
  throw new Error("Unable to claim Stripe webhook event.");
}

async function updateWebhookEventState(
  event: Stripe.Event,
  status: "processed" | "failed",
) {
  const now = new Date().toISOString();
  const payload = status === "processed"
    ? { status, processed_at: now, updated_at: now }
    : { status, updated_at: now };
  const response = await adminSupabaseFetch(webhookEventFilter(event.id), {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(payload),
  });
  const body = await readResponseBody(response);
  if (isMissingStripeWebhookEventsTable(response.status)) return;
  if (!response.ok && isMissingStripeWebhookColumn(response.status, body)) {
    if (status === "processed") {
      const legacy = await adminSupabaseFetch(webhookEventFilter(event.id), {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ processed_at: now }),
      });
      if (legacy.ok || isMissingStripeWebhookEventsTable(legacy.status)) return;
      logServerError(
        "stripe.webhook.idempotency_state_update_failed",
        new Error(`legacy processed update failed with HTTP ${legacy.status}`),
        { eventId: event.id, status, httpStatus: legacy.status },
      );
      return;
    }

    const deleted = await adminSupabaseFetch(webhookEventFilter(event.id), {
      method: "DELETE",
      headers: { Prefer: "return=minimal" },
    });
    if (deleted.ok || isMissingStripeWebhookEventsTable(deleted.status)) return;
    logServerError(
      "stripe.webhook.idempotency_state_update_failed",
      new Error(`legacy failed cleanup failed with HTTP ${deleted.status}`),
      { eventId: event.id, status, httpStatus: deleted.status },
    );
    return;
  }
  if (!response.ok) {
    logServerError(
      "stripe.webhook.idempotency_state_update_failed",
      new Error(`state update failed with HTTP ${response.status}`),
      { eventId: event.id, status, httpStatus: response.status },
    );
  }
}

export async function markStripeWebhookEventProcessed(event: Stripe.Event) {
  await updateWebhookEventState(event, "processed");
}

export async function markStripeWebhookEventFailed(event: Stripe.Event) {
  await updateWebhookEventState(event, "failed");
}

export async function syncOwnedCheckoutSession(options: {
  userId: string;
  customerId: string;
  sessionId: string;
  kind: "subscription" | "tokens";
}) {
  const stripe = getStripeClient();
  const session = await stripe.checkout.sessions.retrieve(options.sessionId);
  const sessionCustomerId = customerIdOf(session.customer);
  if (sessionCustomerId !== options.customerId) {
    throw new Error("Checkout session does not belong to this account.");
  }
  if (session.metadata?.user_id && session.metadata.user_id !== options.userId) {
    throw new Error("Checkout session does not belong to this account.");
  }

  if (options.kind === "tokens") {
    if (session.metadata?.kind === "token_purchase") {
      await fulfillTokenPurchase(session, false);
    }
  } else if (session.mode === "subscription") {
    await handleCheckoutSession(session, false);
  }

  return {
    id: session.id,
    status: session.status ?? "open",
    paymentStatus: session.payment_status ?? "unpaid",
  };
}
