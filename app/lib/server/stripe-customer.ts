import "server-only";

import { getStripeClient } from "@/app/lib/stripe";
import { adminSupabaseFetch } from "@/app/lib/server/admin";
import {
  getSupabaseEnv,
  supabaseFetch,
} from "@/app/lib/server/supabaseRest";

export type BillingCustomerRow = {
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  status?: string | null;
  price_id?: string | null;
  current_period_end?: string | null;
};

export async function loadBillingCustomer(
  userId: string,
  accessToken: string,
): Promise<BillingCustomerRow | null> {
  const env = getSupabaseEnv();
  const response = await supabaseFetch(
    env,
    `billing_customers?user_id=eq.${encodeURIComponent(userId)}&select=stripe_customer_id,stripe_subscription_id,status,price_id,current_period_end&limit=1`,
    { accessToken },
  );
  if (!response.ok) {
    throw new Error("Unable to load billing customer.");
  }
  const rows = await response.json() as BillingCustomerRow[];
  return rows[0] ?? null;
}

async function persistBillingCustomer(userId: string, customerId: string) {
  const response = await adminSupabaseFetch("billing_customers?on_conflict=user_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify({
      user_id: userId,
      stripe_customer_id: customerId,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!response.ok) {
    throw new Error("Unable to save billing customer.");
  }
}

async function readPersistedCustomerId(userId: string) {
  const response = await adminSupabaseFetch(
    `billing_customers?user_id=eq.${encodeURIComponent(userId)}&select=stripe_customer_id&limit=1`,
  );
  if (!response.ok) return null;
  const rows = await response.json() as Array<{ stripe_customer_id?: string | null }>;
  return rows[0]?.stripe_customer_id ?? null;
}

async function customerBelongsToUser(customerId: string, userId: string) {
  const stripe = getStripeClient();
  const customer = await stripe.customers.retrieve(customerId);
  if (customer.deleted) return false;
  const owner = customer.metadata?.user_id;
  return !owner || owner === userId;
}

export async function getOrCreateStripeCustomer(options: {
  userId: string;
  accessToken: string;
  email?: string | null;
}) {
  const existing = await loadBillingCustomer(options.userId, options.accessToken);
  if (existing?.stripe_customer_id) {
    if (await customerBelongsToUser(existing.stripe_customer_id, options.userId)) {
      return existing.stripe_customer_id;
    }
    throw new Error("Stored Stripe customer does not belong to this account.");
  }

  const stripe = getStripeClient();
  const customer = await stripe.customers.create(
    {
      email: options.email || undefined,
      metadata: { user_id: options.userId },
    },
    { idempotencyKey: `krythiq-customer-${options.userId}` },
  );

  try {
    await persistBillingCustomer(options.userId, customer.id);
  } catch (error) {
    const persisted = await readPersistedCustomerId(options.userId);
    if (persisted) return persisted;
    throw error;
  }

  const persisted = await readPersistedCustomerId(options.userId);
  return persisted ?? customer.id;
}

export async function requireOwnedStripeCustomer(userId: string, accessToken: string) {
  const customer = await loadBillingCustomer(userId, accessToken);
  const customerId = customer?.stripe_customer_id ?? null;
  if (!customerId) return null;
  if (!(await customerBelongsToUser(customerId, userId))) {
    throw new Error("Stored Stripe customer does not belong to this account.");
  }
  return { ...customer, stripe_customer_id: customerId };
}
