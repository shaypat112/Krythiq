export const BILLING_PLAN_IDS = ["pro", "team", "max"] as const;
export const BILLING_CYCLES = ["monthly", "yearly"] as const;
export const YEARLY_DISCOUNT_PERCENT = 20;

export type BillingPlanId = (typeof BILLING_PLAN_IDS)[number];
export type BillingCycle = (typeof BILLING_CYCLES)[number];

export type BillingPriceConfig = {
  pricePro: string;
  priceTeam: string;
  priceMax: string;
  priceProYearly: string;
  priceTeamYearly: string;
  priceMaxYearly: string;
};

export type PlanCatalogEntry = {
  id: BillingPlanId;
  name: string;
  description: string;
  monthlyAmount: number;
  yearlyAmount: number;
  features: string[];
};

export const PLAN_CATALOG: Record<BillingPlanId, PlanCatalogEntry> = {
  pro: {
    id: "pro",
    name: "Pro",
    description: "For developers shipping production applications.",
    monthlyAmount: 2_000,
    yearlyAmount: 19_200,
    features: [
      "2,000 Tokens refreshed every week",
      "Unlimited teams",
      "Higher API limits",
    ],
  },
  team: {
    id: "team",
    name: "Plus",
    description: "For engineering teams sharing repositories and policy.",
    monthlyAmount: 10_000,
    yearlyAmount: 96_000,
    features: [
      "Fair-use unlimited Tokens",
      "Unlimited teams",
      "Higher rate limits for shared workspaces",
    ],
  },
  max: {
    id: "max",
    name: "Max",
    description: "For organizations that need the highest scan and API capacity.",
    monthlyAmount: 25_000,
    yearlyAmount: 240_000,
    features: [
      "Fair-use unlimited Tokens",
      "Unlimited teams",
      "Highest API and expensive-action limits",
    ],
  },
};

export function isBillingPlanId(value: unknown): value is BillingPlanId {
  return value === "pro" || value === "team" || value === "max";
}

export function normalizeBillingPlanId(value: unknown): BillingPlanId | null {
  if (value === "plus") return "team";
  return isBillingPlanId(value) ? value : null;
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
  if (planId === "max") {
    return billingCycle === "yearly" ? prices.priceMaxYearly : prices.priceMax;
  }
  return billingCycle === "yearly" ? prices.priceTeamYearly : prices.priceTeam;
}

export function configuredSubscriptionPriceIds(prices: BillingPriceConfig) {
  return [
    prices.pricePro,
    prices.priceTeam,
    prices.priceMax,
    prices.priceProYearly,
    prices.priceTeamYearly,
    prices.priceMaxYearly,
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
  if (priceId === prices.priceMax || priceId === prices.priceMaxYearly) return "max";
  if (priceId === prices.priceTeam || priceId === prices.priceTeamYearly) return "team";
  if (priceId === prices.pricePro || priceId === prices.priceProYearly) return "pro";
  return null;
}

export function formatPlanName(
  priceId: string | null | undefined,
  prices: BillingPriceConfig,
) {
  const planId = planIdFromPriceId(priceId, prices);
  if (planId) return PLAN_CATALOG[planId].name;
  if (!priceId) return "No active plan";
  return "Custom";
}

export function parseCheckoutSelection(body: unknown):
  | { ok: true; planId: BillingPlanId; billingCycle: BillingCycle }
  | { ok: false; error: string } {
  const payload = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const planId = normalizeBillingPlanId(payload.planId ?? "pro");
  const billingCycle = payload.billingCycle ?? "monthly";
  if (!planId) {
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

export function yearlyDiscountPercent(monthlyAmount: number, yearlyAmount: number) {
  if (monthlyAmount <= 0) return 0;
  return Math.max(0, Math.round(((monthlyAmount * 12 - yearlyAmount) / (monthlyAmount * 12)) * 100));
}

export function fallbackPlans() {
  return BILLING_PLAN_IDS.map((planId) => {
    const plan = PLAN_CATALOG[planId];
    return {
      id: plan.id,
      name: plan.name,
      description: plan.description,
      priceId: null as string | null,
      amount: plan.monthlyAmount,
      currency: "usd",
      interval: "month",
      yearlyAmount: plan.yearlyAmount,
      yearlyPriceId: null as string | null,
      yearlyDiscountPercent: yearlyDiscountPercent(plan.monthlyAmount, plan.yearlyAmount),
      features: plan.features,
      checkoutAvailable: false,
    };
  });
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
