import Stripe from "stripe";

export type StripeMode = "test" | "live";

export type StripeConfig = {
  secretKey: string;
  publishableKey: string;
  webhookSecret: string;
  pricePro: string;
  priceTeam: string;
  priceMax: string;
  priceProYearly: string;
  priceTeamYearly: string;
  priceMaxYearly: string;
  mode: StripeMode | null;
  testMode: boolean;
  configured: boolean;
  webhookConfigured: boolean;
};

const STRIPE_API_VERSION = "2026-02-25.clover" as const;

function readEnv(name: string) {
  return process.env[name]?.trim() ?? "";
}

function secretKeyMode(key: string): StripeMode | null {
  if (key.startsWith("sk_test_") || key.startsWith("rk_test_")) return "test";
  if (key.startsWith("sk_live_") || key.startsWith("rk_live_")) return "live";
  return null;
}

function publishableKeyMode(key: string): StripeMode | null {
  if (key.startsWith("pk_test_")) return "test";
  if (key.startsWith("pk_live_")) return "live";
  return null;
}

export function getStripeConfig(): StripeConfig {
  const configuredSecretKey = readEnv("STRIPE_SECRET_KEY");
  const configuredPublishableKey = readEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY");
  const secretMode = secretKeyMode(configuredSecretKey);
  const publishableMode = publishableKeyMode(configuredPublishableKey);
  const keysMatch = Boolean(secretMode && publishableMode && secretMode === publishableMode);
  const secretKey = keysMatch ? configuredSecretKey : "";
  const publishableKey = keysMatch ? configuredPublishableKey : "";
  const webhookSecret = readEnv("STRIPE_WEBHOOK_SECRET");

  return {
    secretKey,
    publishableKey,
    webhookSecret,
    pricePro: readEnv("STRIPE_PRICE_PRO"),
    priceTeam: readEnv("STRIPE_PRICE_TEAM"),
    priceMax: readEnv("STRIPE_PRICE_MAX"),
    priceProYearly: readEnv("STRIPE_PRICE_PRO_YEARLY"),
    priceTeamYearly: readEnv("STRIPE_PRICE_TEAM_YEARLY"),
    priceMaxYearly: readEnv("STRIPE_PRICE_MAX_YEARLY"),
    mode: keysMatch ? secretMode : null,
    testMode: keysMatch && secretMode === "test",
    configured: Boolean(secretKey && publishableKey),
    webhookConfigured: Boolean(secretKey && webhookSecret.startsWith("whsec_")),
  };
}

let cachedSecretKey = "";
let cachedClient: Stripe | null = null;

export function getStripeClient() {
  const { secretKey } = getStripeConfig();
  if (!secretKey) {
    throw new Error("Stripe is not configured.");
  }
  if (!cachedClient || cachedSecretKey !== secretKey) {
    cachedClient = new Stripe(secretKey, { apiVersion: STRIPE_API_VERSION });
    cachedSecretKey = secretKey;
  }
  return cachedClient;
}

export function getStripeWebhookVerifier() {
  const { secretKey } = getStripeConfig();
  return new Stripe(secretKey || "sk_test_webhook_verification", {
    apiVersion: STRIPE_API_VERSION,
  });
}

export function stripeConfigurationError() {
  const secretKey = readEnv("STRIPE_SECRET_KEY");
  const publishableKey = readEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY");
  if (!secretKey || !publishableKey) {
    return "Stripe is not configured for this environment.";
  }
  const secretMode = secretKeyMode(secretKey);
  const publishableMode = publishableKeyMode(publishableKey);
  if (!secretMode || !publishableMode) {
    return "Stripe keys are invalid. Use matching test or live keys.";
  }
  if (secretMode !== publishableMode) {
    return "Stripe secret and publishable keys must both be test mode or both be live mode.";
  }
  return "Stripe is not configured for this environment.";
}

export function isAllowedPublishableKey(key: string) {
  const mode = publishableKeyMode(key.trim());
  const configured = getStripeConfig();
  return Boolean(mode && configured.mode && mode === configured.mode);
}
