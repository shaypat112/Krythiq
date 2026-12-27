export const BILLING_PLAN_IDS = ["pro", "team"] as const;
export const BILLING_CYCLES = ["monthly", "yearly"] as const;

export type BillingPlanId = (typeof BILLING_PLAN_IDS)[number];
export type BillingCycle = (typeof BILLING_CYCLES)[number];

export type BillingPriceConfig = {
  pricePro: string;
  priceTeam: string;
  priceProYearly: string;
  priceTeamYearly: string;
};

export function isBillingPlanId(value: unknown): value is BillingPlanId {
  return value === "pro" || value === "team";
}

export function isBillingCycle(value: unknown): value is BillingCycle {
  return value === "monthly" || value === "yearly";
}

export function planPriceId(
  planId: BillingPlanId,
  billingCycle: BillingCycle,
  prices: BillingPriceConfig,
) {
  if (planId === "pro") {
    return billingCycle === "yearly" ? prices.priceProYearly : prices.pricePro;
  }
  return billingCycle === "yearly" ? prices.priceTeamYearly : prices.priceTeam;
}

export function configuredSubscriptionPriceIds(prices: BillingPriceConfig) {
  return [
    prices.pricePro,
    prices.priceTeam,
    prices.priceProYearly,
    prices.priceTeamYearly,
  ].filter(Boolean);
}

export function isConfiguredSubscriptionPrice(
  priceId: string | null | undefined,
  prices: BillingPriceConfig,
) {
  return Boolean(priceId && configuredSubscriptionPriceIds(prices).includes(priceId));
}

export function planIdFromPriceId(
  priceId: string | null | undefined,
  prices: BillingPriceConfig,
): BillingPlanId | null {
  if (!priceId) return null;
  if (priceId === prices.pricePro || priceId === prices.priceProYearly) return "pro";
  if (priceId === prices.priceTeam || priceId === prices.priceTeamYearly) return "team";
  return null;
}

export function formatPlanName(
  priceId: string | null | undefined,
  prices: BillingPriceConfig,
) {
  const planId = planIdFromPriceId(priceId, prices);
  if (planId === "team") return "Plus";
  if (planId === "pro") return "Pro";
  if (!priceId) return "No active plan";
  return "Custom";
}

export function parseCheckoutSelection(body: unknown):
  | { ok: true; planId: BillingPlanId; billingCycle: BillingCycle }
  | { ok: false; error: string } {
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const planId = payload.planId ?? "pro";
  const billingCycle = payload.billingCycle ?? "monthly";
  if (!isBillingPlanId(planId)) {
    return { ok: false, error: "Choose a valid subscription plan." };
  }
  if (!isBillingCycle(billingCycle)) {
    return { ok: false, error: "Choose monthly or yearly billing." };
  }
  return { ok: true, planId, billingCycle };
}

export function isActiveSubscriptionStatus(status: string | null | undefined) {
  return status === "active" || status === "trialing" || status === "past_due";
}

export function checkoutReturnPath(kind: "subscription" | "tokens") {
  return kind === "tokens"
    ? "/buy-tokens?checkout=complete&session_id={CHECKOUT_SESSION_ID}"
    : "/billing?checkout=complete&session_id={CHECKOUT_SESSION_ID}";
}

export function billingPortalReturnPath() {
  return "/settings?section=billing";
}

export function readCheckoutReturn(search: string | URLSearchParams) {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const checkout = params.get("checkout");
  const sessionId = params.get("session_id")?.trim() ?? "";
  const validSession = /^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId);
  if (checkout === "complete" && validSession) {
    return { state: "complete" as const, sessionId };
  }
  if (checkout === "canceled") {
    return { state: "canceled" as const, sessionId: null };
  }
  return { state: "idle" as const, sessionId: null };
}
