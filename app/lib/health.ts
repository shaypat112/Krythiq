import { stripeWebhookRequiresIdempotency } from "./stripe-webhook.ts";

export type HealthCheckState = "ok" | "missing" | "mismatch";

export type HealthReport = {
  status: "ok" | "degraded" | "unavailable";
  ready: boolean;
  service: "krythiq";
  checks: {
    supabase: {
      publicConfig: HealthCheckState;
      serviceRole: HealthCheckState;
    };
    stripe: {
      keys: HealthCheckState;
      webhook: HealthCheckState;
      idempotency: "required" | "optional";
      mode: "test" | "live" | null;
      prices: {
        pro: boolean;
        plus: boolean;
        max: boolean;
        yearly: boolean;
      };
    };
    publicOrigin: HealthCheckState;
  };
};

function readEnv(env: NodeJS.ProcessEnv, name: string) {
  return env[name]?.trim() ?? "";
}

function present(env: NodeJS.ProcessEnv, name: string) {
  return Boolean(readEnv(env, name));
}

function browserSupabaseKey(env: NodeJS.ProcessEnv) {
  return (
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    ""
  );
}

function publicOriginState(env: NodeJS.ProcessEnv): HealthCheckState {
  const configured = readEnv(env, "NEXT_PUBLIC_SITE_URL");
  if (!configured) return env.NODE_ENV === "production" ? "missing" : "ok";
  try {
    const url = new URL(configured);
    return url.protocol === "http:" || url.protocol === "https:"
      ? "ok"
      : "mismatch";
  } catch {
    return "mismatch";
  }
}

function stripeMode(secretKey: string, publishableKey: string) {
  const secretMode: "test" | "live" | null =
    secretKey.startsWith("sk_test_") || secretKey.startsWith("rk_test_")
      ? "test"
      : secretKey.startsWith("sk_live_") || secretKey.startsWith("rk_live_")
        ? "live"
        : null;
  const publishableMode: "test" | "live" | null = publishableKey.startsWith(
    "pk_test_",
  )
    ? "test"
    : publishableKey.startsWith("pk_live_")
      ? "live"
      : null;
  if (!secretMode || !publishableMode)
    return {
      mode: null,
      state:
        secretKey || publishableKey
          ? ("mismatch" as const)
          : ("missing" as const),
    };
  if (secretMode !== publishableMode)
    return { mode: null, state: "mismatch" as const };
  return { mode: secretMode, state: "ok" as const };
}

export function buildHealthReport(
  env: NodeJS.ProcessEnv = process.env,
): HealthReport {
  const supabaseReady =
    present(env, "NEXT_PUBLIC_SUPABASE_URL") &&
    Boolean(browserSupabaseKey(env).trim());
  const stripe = stripeMode(
    readEnv(env, "STRIPE_SECRET_KEY"),
    readEnv(env, "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"),
  );
  const webhookConfigured =
    stripe.state === "ok" &&
    readEnv(env, "STRIPE_WEBHOOK_SECRET").startsWith("whsec_");
  const prices = {
    pro: present(env, "STRIPE_PRICE_PRO"),
    plus: present(env, "STRIPE_PRICE_TEAM"),
    max: present(env, "STRIPE_PRICE_MAX"),
    yearly:
      present(env, "STRIPE_PRICE_PRO_YEARLY") &&
      present(env, "STRIPE_PRICE_TEAM_YEARLY") &&
      present(env, "STRIPE_PRICE_MAX_YEARLY"),
  };
  const publicOrigin = publicOriginState(env);

  const checks: HealthReport["checks"] = {
    supabase: {
      publicConfig: supabaseReady ? "ok" : "missing",
      serviceRole: present(env, "SUPABASE_SERVICE_ROLE_KEY") ? "ok" : "missing",
    },
    stripe: {
      keys: stripe.state,
      webhook: webhookConfigured ? "ok" : "missing",
      idempotency: stripeWebhookRequiresIdempotency(env)
        ? "required"
        : "optional",
      mode: stripe.mode,
      prices,
    },
    publicOrigin,
  };

  const ready = checks.supabase.publicConfig === "ok";
  const fullyConfigured =
    ready &&
    checks.supabase.serviceRole === "ok" &&
    checks.stripe.keys === "ok" &&
    checks.stripe.webhook === "ok" &&
    prices.pro &&
    prices.plus &&
    prices.max &&
    prices.yearly &&
    checks.publicOrigin === "ok";

  return {
    status: !ready ? "unavailable" : fullyConfigured ? "ok" : "degraded",
    ready,
    service: "krythiq",
    checks,
  };
}

export function healthHttpStatus(report: HealthReport) {
  return report.ready ? 200 : 503;
}
