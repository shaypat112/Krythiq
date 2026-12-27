import "server-only";

import Stripe from "stripe";
import { getConfiguredTokenPack, isTokenPackId } from "@/app/lib/token-packs";
import { getStripeClient, getStripeConfig } from "@/app/lib/stripe";
import { isConfiguredSubscriptionPrice } from "@/app/lib/billing-plans";
import { interpretStripeWebhookClaim } from "@/app/lib/stripe-webhook";
import { adminSupabaseFetch } from "@/app/lib/server/admin";
import { createNotification } from "@/app/lib/server/notifications";
import { getSupabaseEnv } from "@/app/lib/server/supabaseRest";
import { logServerError, logServerInfo } from "@/app/lib/server/logger";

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

export async function claimStripeWebhookEvent(event: Stripe.Event) {
  const existing = await adminSupabaseFetch(
    `stripe_webhook_events?event_id=eq.${encodeURIComponent(event.id)}&select=event_id&limit=1`,
  );
  const rows = existing.ok ? await existing.json() as Array<{ event_id?: string }> : [];
  const claim = interpretStripeWebhookClaim(existing.status, rows);
  if (claim === "unavailable") {
    logServerInfo("stripe.webhook.idempotency_table_missing", { eventId: event.id });
    return "unavailable" as const;
  }
  if (claim === "error") {
    throw new Error("Unable to check Stripe webhook idempotency.");
  }
  return claim;
}

export async function recordStripeWebhookEvent(event: Stripe.Event) {
  const response = await adminSupabaseFetch("stripe_webhook_events?on_conflict=event_id", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
    body: JSON.stringify({
      event_id: event.id,
      event_type: event.type,
      processed_at: new Date().toISOString(),
    }),
  });
  if (response.status === 404 || response.status === 406) return;
  if (!response.ok) {
    logServerError("stripe.webhook.idempotency_record_failed", new Error("record failed"), {
      eventId: event.id,
    });
  }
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
