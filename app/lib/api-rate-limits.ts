export type ApiPlanId = "free" | "pro" | "team" | "max";

export type ApiLimitSettings = {
  apiRequestsPerMinute: number;
  expensiveRequestsPerMinute: number;
};

export const apiPlanCatalog: Record<ApiPlanId, {
  name: string;
  audience: string;
  pricePosition: string;
  included: string;
  limits: ApiLimitSettings;
}> = {
  free: {
    name: "Free",
    audience: "Trying Krythiq on personal projects",
    pricePosition: "$0 while validating the workflow",
    included: "Core repository scans and in-app results",
    limits: { apiRequestsPerMinute: 60, expensiveRequestsPerMinute: 5 },
  },
  pro: {
    name: "Pro",
    audience: "Developers shipping production applications",
    pricePosition: "$20/month or $192/year",
    included: "Higher limits, integrations, and longer history",
    limits: { apiRequestsPerMinute: 300, expensiveRequestsPerMinute: 20 },
  },
  team: {
    name: "Plus",
    audience: "Engineering teams sharing repositories and policy",
    pricePosition: "$100/month or $960/year",
    included: "Fair-use unlimited Tokens, unlimited teams, and higher shared limits",
    limits: { apiRequestsPerMinute: 1200, expensiveRequestsPerMinute: 60 },
  },
  max: {
    name: "Max",
    audience: "Organizations that need the highest scan and API capacity",
    pricePosition: "$250/month or $2,400/year",
    included: "Fair-use unlimited Tokens, unlimited teams, and the highest standard limits",
    limits: { apiRequestsPerMinute: 2400, expensiveRequestsPerMinute: 120 },
  },
};

export function isApiPlanId(value: unknown): value is ApiPlanId {
  return value === "free" || value === "pro" || value === "team" || value === "max";
}

export function planFromPriceId(priceId: string | null | undefined): ApiPlanId {
  if (
    priceId &&
    (priceId === process.env.STRIPE_PRICE_MAX ||
      priceId === process.env.STRIPE_PRICE_MAX_YEARLY)
  ) return "max";
  if (
    priceId &&
    (priceId === process.env.STRIPE_PRICE_TEAM ||
      priceId === process.env.STRIPE_PRICE_TEAM_YEARLY)
  ) return "team";
  if (
    priceId &&
    (priceId === process.env.STRIPE_PRICE_PRO ||
      priceId === process.env.STRIPE_PRICE_PRO_YEARLY)
  ) return "pro";
  return "free";
}

function boundedInteger(value: unknown, fallback: number, min: number, max: number) {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

export function normalizeApiLimits(value: Partial<ApiLimitSettings> | null | undefined, planId: ApiPlanId): ApiLimitSettings {
  const maximum = apiPlanCatalog[planId].limits;
  return {
    apiRequestsPerMinute: boundedInteger(value?.apiRequestsPerMinute, maximum.apiRequestsPerMinute, 10, maximum.apiRequestsPerMinute),
    expensiveRequestsPerMinute: boundedInteger(value?.expensiveRequestsPerMinute, maximum.expensiveRequestsPerMinute, 1, maximum.expensiveRequestsPerMinute),
  };
}
