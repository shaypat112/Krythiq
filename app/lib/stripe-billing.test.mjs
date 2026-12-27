import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import Stripe from "stripe";
import {
  checkoutReturnPath,
  fallbackPlans,
  formatPlanName,
  isActiveSubscriptionStatus,
  isConfiguredSubscriptionPrice,
  parseCheckoutSelection,
  planIdFromPriceId,
  planPriceId,
  readCheckoutReturn,
  yearlyDiscountPercent,
} from "./billing-plans.ts";
import { checkoutSyncMessage, isCheckoutSessionId } from "./billing-sync.ts";
import { getStripeConfig, isAllowedPublishableKey, stripeConfigurationError } from "./stripe.ts";
import { hasPaymentFailure, toUsageItems } from "./billing-usage.ts";

const checkoutRoute = await readFile(new URL("../api/billing/checkout/route.ts", import.meta.url), "utf8");
const portalRoute = await readFile(new URL("../api/billing/portal/route.ts", import.meta.url), "utf8");
const webhookRoute = await readFile(new URL("../api/stripe/webhook/route.ts", import.meta.url), "utf8");
const tokenCheckoutRoute = await readFile(new URL("../api/tokens/checkout/route.ts", import.meta.url), "utf8");
const billingSyncRoute = await readFile(new URL("../api/billing/sync/route.ts", import.meta.url), "utf8");
const tokenSyncRoute = await readFile(new URL("../api/tokens/sync/route.ts", import.meta.url), "utf8");
const billingClient = await readFile(new URL("../billing/BillingClient.tsx", import.meta.url), "utf8");
const buyTokensClient = await readFile(new URL("../buy-tokens/BuyTokensClient.tsx", import.meta.url), "utf8");
const settingsBilling = await readFile(new URL("../settings/profile/billing.tsx", import.meta.url), "utf8");
const appShell = await readFile(new URL("../components/AppShell.tsx", import.meta.url), "utf8");
const mobileWorkspace = await readFile(new URL("./mobile-workspace.ts", import.meta.url), "utf8");

const priceConfig = {
  pricePro: "price_pro_month",
  priceTeam: "price_team_month",
  priceMax: "price_max_month",
  priceProYearly: "price_pro_year",
  priceTeamYearly: "price_team_year",
  priceMaxYearly: "price_max_year",
};

function withEnv(overrides, run) {
  const previous = {};
  for (const [key, value] of Object.entries(overrides)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("checkout selection accepts only server-known plans and cycles", () => {
  assert.deepEqual(parseCheckoutSelection({ planId: "team", billingCycle: "yearly" }), {
    ok: true,
    planId: "team",
    billingCycle: "yearly",
  });
  assert.deepEqual(parseCheckoutSelection({ planId: "plus", billingCycle: "monthly" }), {
    ok: true,
    planId: "team",
    billingCycle: "monthly",
  });
  assert.deepEqual(parseCheckoutSelection({ planId: "max", billingCycle: "yearly" }), {
    ok: true,
    planId: "max",
    billingCycle: "yearly",
  });
  assert.equal(parseCheckoutSelection({ planId: "enterprise", billingCycle: "monthly" }).ok, false);
  assert.equal(parseCheckoutSelection({ planId: "pro", billingCycle: "weekly" }).ok, false);
  const ignoredClientPrice = parseCheckoutSelection({ amount: 1, priceId: "price_attacker" });
  assert.equal(ignoredClientPrice.ok, true);
  if (ignoredClientPrice.ok) assert.equal(ignoredClientPrice.planId, "pro");
  assert.equal(planPriceId("pro", "monthly", priceConfig), "price_pro_month");
  assert.equal(planPriceId("team", "yearly", priceConfig), "price_team_year");
  assert.equal(planPriceId("max", "monthly", priceConfig), "price_max_month");
  assert.equal(planPriceId("max", "yearly", priceConfig), "price_max_year");
  assert.equal(formatPlanName("price_team_year", priceConfig), "Plus");
  assert.equal(formatPlanName("price_pro_month", priceConfig), "Pro");
  assert.equal(formatPlanName("price_max_year", priceConfig), "Max");
  assert.equal(planIdFromPriceId("price_pro_year", priceConfig), "pro");
  assert.equal(planIdFromPriceId("price_team_month", priceConfig), "team");
  assert.equal(planIdFromPriceId("price_max_month", priceConfig), "max");
  assert.equal(planIdFromPriceId("price_unknown", priceConfig), null);
  assert.equal(planIdFromPriceId(null, priceConfig), null);
  assert.equal(isConfiguredSubscriptionPrice("price_max_year", priceConfig), true);
  assert.equal(isConfiguredSubscriptionPrice("price_attacker", priceConfig), false);
  assert.equal(formatPlanName(null, priceConfig), "No active plan");
  assert.equal(formatPlanName("price_custom", priceConfig), "Custom");
});

test("catalog fallbacks keep the 20 percent yearly discount", () => {
  const plans = fallbackPlans();
  assert.deepEqual(plans.map((plan) => [plan.id, plan.amount, plan.yearlyAmount]), [
    ["pro", 2000, 19200],
    ["team", 10000, 96000],
    ["max", 25000, 240000],
  ]);
  assert.equal(yearlyDiscountPercent(2000, 19200), 20);
  assert.equal(yearlyDiscountPercent(10000, 96000), 20);
  assert.equal(yearlyDiscountPercent(25000, 240000), 20);
});

test("Stripe config requires matching test or live keys", () => {
  withEnv({
    STRIPE_SECRET_KEY: "sk_test_123",
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_123",
    STRIPE_WEBHOOK_SECRET: "whsec_123",
    STRIPE_PRICE_MAX: "price_max_month",
    STRIPE_PRICE_MAX_YEARLY: "price_max_year",
  }, () => {
    const config = getStripeConfig();
    assert.equal(config.priceMax, "price_max_month");
    assert.equal(config.priceMaxYearly, "price_max_year");
    assert.equal(config.configured, true);
    assert.equal(config.testMode, true);
    assert.equal(config.mode, "test");
    assert.equal(config.webhookConfigured, true);
    assert.equal(isAllowedPublishableKey("pk_test_123"), true);
    assert.equal(isAllowedPublishableKey("pk_live_123"), false);
  });

  withEnv({
    STRIPE_SECRET_KEY: "sk_live_123",
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_123",
    STRIPE_WEBHOOK_SECRET: "whsec_live",
  }, () => {
    const config = getStripeConfig();
    assert.equal(config.configured, true);
    assert.equal(config.testMode, false);
    assert.equal(config.mode, "live");
  });

  withEnv({
    STRIPE_SECRET_KEY: "sk_live_123",
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_123",
  }, () => {
    assert.equal(getStripeConfig().configured, false);
    assert.match(stripeConfigurationError(), /both be test mode or both be live mode/);
  });
});

test("webhook signatures are verified against the raw body", () => {
  const stripe = new Stripe("sk_test_webhook_verification");
  const payload = JSON.stringify({
    id: "evt_test_123",
    object: "event",
    type: "checkout.session.completed",
    livemode: false,
    data: { object: { id: "cs_test_123" } },
  });
  const secret = "whsec_test_secret";
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
  const event = stripe.webhooks.constructEvent(payload, header, secret);
  assert.equal(event.id, "evt_test_123");
  assert.throws(() => stripe.webhooks.constructEvent(payload, header, "whsec_other"));
  assert.throws(() => stripe.webhooks.constructEvent(`${payload} `, header, secret));
});

test("checkout return URLs and session IDs stay on the configured public origin contract", () => {
  assert.equal(checkoutReturnPath("subscription"), "/billing?checkout=complete&session_id={CHECKOUT_SESSION_ID}");
  assert.equal(checkoutReturnPath("tokens"), "/buy-tokens?checkout=complete&session_id={CHECKOUT_SESSION_ID}");
  assert.deepEqual(readCheckoutReturn("checkout=complete&session_id=cs_test_abc123"), {
    state: "complete",
    sessionId: "cs_test_abc123",
  });
  assert.equal(readCheckoutReturn("checkout=complete&session_id=https://evil.example").state, "idle");
  assert.equal(isCheckoutSessionId("cs_live_ABC123"), true);
  assert.equal(isCheckoutSessionId("cs_test_abc/../x"), false);
  assert.match(checkoutSyncMessage("tokens", "paid"), /Tokens/);
  assert.match(checkoutSyncMessage("subscription", "open"), /still open/);
  assert.match(checkoutSyncMessage("subscription", "expired"), /expired/);
});

test("failed subscription states stay visible to billing UI", () => {
  assert.equal(hasPaymentFailure("past_due"), true);
  assert.equal(hasPaymentFailure("unpaid"), true);
  assert.equal(hasPaymentFailure("active"), false);
  assert.equal(isActiveSubscriptionStatus("trialing"), true);
  assert.equal(isActiveSubscriptionStatus("canceled"), false);
  assert.deepEqual(toUsageItems([{
    id: "txn_1",
    amount: 15,
    transaction_type: "debit",
    description: "Architecture health",
    created_at: "2026-12-27T00:00:00.000Z",
  }]), [{
    id: "txn_1",
    activity: "Architecture health",
    date: "2026-12-27T00:00:00.000Z",
    type: "debit",
    tokens: 15,
  }]);
});

test("billing routes bind checkout and portal to verified users and public origin", () => {
  assert.match(checkoutRoute, /requireVerifiedRequestAuth/);
  assert.match(checkoutRoute, /parseCheckoutSelection/);
  assert.match(checkoutRoute, /planPriceId/);
  assert.match(checkoutRoute, /publicAppOrigin/);
  assert.match(checkoutRoute, /getOrCreateStripeCustomer/);
  assert.doesNotMatch(checkoutRoute, /new URL\([^)]*request\.url/);
  assert.doesNotMatch(checkoutRoute, /unit_amount/);
  assert.match(portalRoute, /requireOwnedStripeCustomer/);
  assert.match(portalRoute, /publicAppOrigin/);
  assert.match(portalRoute, /billingPortalReturnPath/);
  assert.match(tokenCheckoutRoute, /getOrCreateStripeCustomer/);
  assert.match(tokenCheckoutRoute, /publicAppOrigin/);
  assert.match(tokenCheckoutRoute, /idempotencyKey/);
});

test("webhook handler verifies signatures, mode, and idempotency without leaking internals", () => {
  assert.match(webhookRoute, /request\.text\(\)/);
  assert.match(webhookRoute, /constructEvent/);
  assert.match(webhookRoute, /claimStripeWebhookEvent/);
  assert.match(webhookRoute, /markStripeWebhookEventProcessed/);
  assert.match(webhookRoute, /markStripeWebhookEventFailed/);
  assert.match(webhookRoute, /stripeWebhookRequiresIdempotency/);
  assert.match(webhookRoute, /event\.livemode !== expectedLiveMode/);
  assert.match(webhookRoute, /Webhook signature verification failed/);
  assert.doesNotMatch(webhookRoute, /Webhook Error:/);
  assert.match(billingSyncRoute, /syncOwnedCheckoutSession/);
  assert.match(tokenSyncRoute, /kind: "tokens"/);
});

test("token fulfillment checks pack price, amount, and currency before crediting", async () => {
  const billingServer = await readFile(new URL("./server/stripe-billing.ts", import.meta.url), "utf8");
  assert.match(billingServer, /session.amount_total !== price.unit_amount/);
  assert.match(billingServer, /session.currency !== price.currency/);
  assert.match(billingServer, /credit_token_purchase/);
  assert.match(billingServer, /syncSubscriptionById/);
});

test("webhook and checkout resolve Max through the shared price map", async () => {
  const billingServer = await readFile(new URL("./server/stripe-billing.ts", import.meta.url), "utf8");
  const plansRoute = await readFile(new URL("../api/billing/plans/route.ts", import.meta.url), "utf8");
  assert.match(checkoutRoute, /planPriceId/);
  assert.match(billingSyncRoute, /syncOwnedCheckoutSession/);
  assert.match(billingServer, /priceMax/);
  assert.match(plansRoute, /BILLING_PLAN_IDS/);
  assert.match(plansRoute, /fallbackPlans/);
});

const moduleUrl = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;

async function loadWebhookRoute() {
  let source = await readFile(new URL("../api/stripe/webhook/route.ts", import.meta.url), "utf8");
  const replacements = {
    "next/server": moduleUrl("export const NextResponse = { json: (body, init) => Response.json(body, init) };"),
    "@/app/lib/stripe": new URL("./stripe.ts", import.meta.url).href,
    "@/app/lib/server/logger": moduleUrl("export function logServerError() {}"),
    "@/app/lib/stripe-webhook": new URL("./stripe-webhook.ts", import.meta.url).href,
    "@/app/lib/server/stripe-billing": moduleUrl(`
      export async function claimStripeWebhookEvent(event) {
        return globalThis.__krythiqWebhookClaim?.(event) ?? "fresh";
      }
      export async function processStripeEvent(event) {
        if (globalThis.__krythiqWebhookProcessImpl) {
          return globalThis.__krythiqWebhookProcessImpl(event);
        }
        globalThis.__krythiqWebhookProcessed = (globalThis.__krythiqWebhookProcessed ?? 0) + 1;
        globalThis.__krythiqLastWebhookEvent = event;
      }
      export async function markStripeWebhookEventProcessed(event) {
        globalThis.__krythiqWebhookMarkedProcessed = (globalThis.__krythiqWebhookMarkedProcessed ?? 0) + 1;
        globalThis.__krythiqLastProcessedEvent = event;
      }
      export async function markStripeWebhookEventFailed(event) {
        globalThis.__krythiqWebhookMarkedFailed = (globalThis.__krythiqWebhookMarkedFailed ?? 0) + 1;
        globalThis.__krythiqLastFailedEvent = event;
      }
    `),
  };
  for (const [specifier, target] of Object.entries(replacements)) {
    source = source.replaceAll(`"${specifier}"`, JSON.stringify(target));
  }
  return import(moduleUrl(ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText));
}

test("webhook route rejects bad signatures, mode mismatches, and duplicate events", async () => {
  const previous = {
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY: process.env.STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY,
  };
  process.env.STRIPE_SECRET_KEY = "sk_test_webhook_route";
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = "pk_test_webhook_route";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_route_secret";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
  delete process.env.STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY;

  const { POST } = await loadWebhookRoute();
  const stripe = new Stripe("sk_test_webhook_route");
  const payload = JSON.stringify({
    id: "evt_duplicate_1",
    object: "event",
    type: "ping",
    livemode: false,
    data: { object: {} },
  });
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: "whsec_route_secret",
  });

  try {
    const missing = await POST(new Request("https://www.krythiq.dev/api/stripe/webhook", {
      method: "POST",
      body: payload,
    }));
    assert.equal(missing.status, 400);

    const invalid = await POST(new Request("https://www.krythiq.dev/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": "t=1,v1=deadbeef" },
      body: payload,
    }));
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).error, "Webhook signature verification failed.");

    const livePayload = JSON.stringify({
      id: "evt_live_1",
      object: "event",
      type: "ping",
      livemode: true,
      data: { object: {} },
    });
    const liveSignature = stripe.webhooks.generateTestHeaderString({
      payload: livePayload,
      secret: "whsec_route_secret",
    });
    const mismatched = await POST(new Request("https://www.krythiq.dev/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": liveSignature },
      body: livePayload,
    }));
    assert.equal(mismatched.status, 400);

    globalThis.__krythiqWebhookClaim = () => "duplicate";
    globalThis.__krythiqWebhookProcessed = 0;
    const duplicate = await POST(new Request("https://www.krythiq.dev/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": signature },
      body: payload,
    }));
    assert.equal(duplicate.status, 200);
    assert.deepEqual(await duplicate.json(), { received: true, duplicate: true });
    assert.equal(globalThis.__krythiqWebhookProcessed, 0);

    globalThis.__krythiqWebhookClaim = () => "in_progress";
    const inProgress = await POST(new Request("https://www.krythiq.dev/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": signature },
      body: payload,
    }));
    assert.equal(inProgress.status, 409);
    assert.equal(globalThis.__krythiqWebhookProcessed, 0);

    globalThis.__krythiqWebhookClaim = () => "unavailable";
    const degraded = await POST(new Request("https://www.krythiq.dev/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": signature },
      body: payload,
    }));
    assert.equal(degraded.status, 200);
    assert.equal(globalThis.__krythiqWebhookProcessed, 1);
    assert.equal(globalThis.__krythiqWebhookMarkedProcessed ?? 0, 0);

    process.env.STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY = "true";
    const required = await POST(new Request("https://www.krythiq.dev/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": signature },
      body: payload,
    }));
    assert.equal(required.status, 503);
    assert.equal((await required.json()).error, "Webhook idempotency storage is required.");
    delete process.env.STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY;

    globalThis.__krythiqWebhookClaim = () => "fresh";
    globalThis.__krythiqWebhookProcessed = 0;
    const accepted = await POST(new Request("https://www.krythiq.dev/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": signature },
      body: payload,
    }));
    assert.equal(accepted.status, 200);
    assert.equal(globalThis.__krythiqWebhookProcessed, 1);
    assert.equal(globalThis.__krythiqWebhookMarkedProcessed, 1);

    globalThis.__krythiqWebhookProcessImpl = async () => {
      throw new Error("handler exploded");
    };
    const failed = await POST(new Request("https://www.krythiq.dev/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": signature },
      body: payload,
    }));
    assert.equal(failed.status, 500);
    assert.equal(globalThis.__krythiqWebhookMarkedFailed, 1);
  } finally {
    delete globalThis.__krythiqWebhookClaim;
    delete globalThis.__krythiqWebhookProcessed;
    delete globalThis.__krythiqLastWebhookEvent;
    delete globalThis.__krythiqWebhookProcessImpl;
    delete globalThis.__krythiqWebhookMarkedProcessed;
    delete globalThis.__krythiqWebhookMarkedFailed;
    delete globalThis.__krythiqLastProcessedEvent;
    delete globalThis.__krythiqLastFailedEvent;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("concurrent webhook deliveries process a Stripe event only once", async () => {
  const previous = {
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  process.env.STRIPE_SECRET_KEY = "sk_test_webhook_route";
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = "pk_test_webhook_route";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_route_secret";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";

  const { POST } = await loadWebhookRoute();
  const stripe = new Stripe("sk_test_webhook_route");
  const payload = JSON.stringify({
    id: "evt_concurrent_route",
    object: "event",
    type: "ping",
    livemode: false,
    data: { object: {} },
  });
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: "whsec_route_secret",
  });
  const claimed = new Set();
  globalThis.__krythiqWebhookProcessed = 0;
  globalThis.__krythiqWebhookClaim = async (event) => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    if (claimed.has(event.id)) return "in_progress";
    claimed.add(event.id);
    return "fresh";
  };

  try {
    const request = () => POST(new Request("https://www.krythiq.dev/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": signature },
      body: payload,
    }));
    const [first, second] = await Promise.all([request(), request()]);
    const statuses = [first.status, second.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    assert.equal(globalThis.__krythiqWebhookProcessed, 1);
  } finally {
    delete globalThis.__krythiqWebhookClaim;
    delete globalThis.__krythiqWebhookProcessed;
    delete globalThis.__krythiqLastWebhookEvent;
    delete globalThis.__krythiqWebhookMarkedProcessed;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("billing UI covers return states, unconfigured env, and mobile checkout", () => {
  assert.match(billingClient, /checkout=complete|checkoutReturn/);
  assert.match(billingClient, /\/api\/billing\/sync/);
  assert.match(billingClient, /Billing is not configured/);
  assert.match(billingClient, /Max \$200\/mo/);
  assert.match(billingClient, /YEARLY_DISCOUNT_PERCENT/);
  assert.match(settingsBilling, /Pro, Plus, and Max/);
  assert.match(buyTokensClient, /\/api\/tokens\/sync/);
  assert.match(settingsBilling, /Payment method needs attention/);
  assert.doesNotMatch(settingsBilling, /Stripe test payment/);
  assert.match(appShell, /isMobileWorkspacePath/);
  assert.match(mobileWorkspace, /"\/billing"/);
  assert.match(mobileWorkspace, /"\/buy-tokens"/);
});
