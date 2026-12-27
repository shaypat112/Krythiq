import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildHealthReport, healthHttpStatus } from "./health.ts";
import { interpretStripeWebhookClaim } from "./stripe-webhook.ts";

const secretPattern =
  /sk_(?:test|live)_|pk_(?:test|live)_|whsec_|service-role|price_/i;

test("health report stays unavailable until public Supabase config is present", () => {
  const report = buildHealthReport({});
  assert.equal(report.ready, false);
  assert.equal(report.status, "unavailable");
  assert.equal(healthHttpStatus(report), 503);
  assert.equal(report.checks.supabase.publicConfig, "missing");
});

test("health report is degraded when billing secrets are incomplete", () => {
  const report = buildHealthReport({
    NODE_ENV: "production",
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "publishable",
    NEXT_PUBLIC_SITE_URL: "https://www.krythiq.dev",
  });
  assert.equal(report.ready, true);
  assert.equal(report.status, "degraded");
  assert.equal(healthHttpStatus(report), 200);
  assert.equal(report.checks.stripe.keys, "missing");
  assert.equal(report.checks.stripe.prices.max, false);
});

test("health report is ok when required production config is present and never echoes secrets", () => {
  const env = {
    NODE_ENV: "production",
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "publishable",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-secret",
    NEXT_PUBLIC_SITE_URL: "https://www.krythiq.dev",
    STRIPE_SECRET_KEY: "sk_test_health",
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_health",
    STRIPE_WEBHOOK_SECRET: "whsec_health",
    STRIPE_PRICE_PRO: "price_pro",
    STRIPE_PRICE_TEAM: "price_team",
    STRIPE_PRICE_MAX: "price_max",
    STRIPE_PRICE_PRO_YEARLY: "price_pro_year",
    STRIPE_PRICE_TEAM_YEARLY: "price_team_year",
    STRIPE_PRICE_MAX_YEARLY: "price_max_year",
  };
  const report = buildHealthReport(env);
  const serialized = JSON.stringify(report);
  assert.equal(report.status, "ok");
  assert.equal(report.checks.stripe.mode, "test");
  assert.equal(report.checks.stripe.prices.yearly, true);
  assert.doesNotMatch(serialized, secretPattern);
  assert.doesNotMatch(
    serialized,
    /service-role-secret|sk_test_health|pk_test_health|whsec_health/,
  );
});

test("health readiness matches the browser Supabase client contract", () => {
  const internalOnly = buildHealthReport({
    SUPABASE_INTERNAL_URL: "https://internal.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
  });
  assert.equal(internalOnly.ready, false);
  assert.equal(internalOnly.checks.supabase.publicConfig, "missing");

  const emptyPublishable = buildHealthReport({
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
  });
  assert.equal(emptyPublishable.ready, false);
  assert.equal(emptyPublishable.checks.supabase.publicConfig, "missing");
});

test("invalid public origins are reported instead of treated as configured", () => {
  const report = buildHealthReport({
    NODE_ENV: "production",
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "publishable",
    NEXT_PUBLIC_SITE_URL: "www.krythiq.dev",
  });
  assert.equal(report.ready, true);
  assert.equal(report.checks.publicOrigin, "mismatch");
  assert.equal(report.status, "degraded");
});

test("mismatched Stripe keys are reported without treating the app as down", () => {
  const report = buildHealthReport({
    NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    STRIPE_SECRET_KEY: "sk_live_health",
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_health",
  });
  assert.equal(report.ready, true);
  assert.equal(report.checks.stripe.keys, "mismatch");
  assert.equal(report.checks.stripe.mode, null);
});

test("webhook idempotency lookup distinguishes missing tables, duplicates, and failures", () => {
  assert.equal(interpretStripeWebhookClaim(404, []), "unavailable");
  assert.equal(interpretStripeWebhookClaim(406, []), "unavailable");
  assert.equal(interpretStripeWebhookClaim(200, []), "fresh");
  assert.equal(
    interpretStripeWebhookClaim(200, [{ event_id: "evt_123" }]),
    "duplicate",
  );
  assert.equal(interpretStripeWebhookClaim(500, []), "error");
  assert.equal(
    interpretStripeWebhookClaim(200, { event_id: "evt_123" }),
    "error",
  );
});

test("health and cloud routes stay public-safe and authenticated where required", async () => {
  const healthRoute = await readFile(
    new URL("../api/health/route.ts", import.meta.url),
    "utf8",
  );
  const pairRoute = await readFile(
    new URL("../api/cloud/pair/route.ts", import.meta.url),
    "utf8",
  );
  const execRoute = await readFile(
    new URL("../api/terminal/exec/route.ts", import.meta.url),
    "utf8",
  );
  const tokensRoute = await readFile(
    new URL("../api/cloud/tokens/route.ts", import.meta.url),
    "utf8",
  );
  const scanWorkflow = await readFile(
    new URL("../../.github/workflows/scan.yml", import.meta.url),
    "utf8",
  );
  assert.match(healthRoute, /buildHealthReport/);
  assert.match(healthRoute, /Cache-Control": "no-store"/);
  assert.doesNotMatch(
    healthRoute,
    /STRIPE_SECRET_KEY|SUPABASE_SERVICE_ROLE_KEY/,
  );
  assert.match(pairRoute, /normalizePairingCode/);
  assert.match(pairRoute, /requireVerifiedRequestAuth/);
  assert.match(execRoute, /requireCloudOrSessionAuth/);
  assert.match(execRoute, /parseCloudCommand/);
  assert.match(tokensRoute, /requireVerifiedRequestAuth/);
  assert.match(
    scanWorkflow,
    /author\.toLowerCase\(\) === reviewer\.toLowerCase\(\)/,
  );
  assert.match(scanWorkflow, /Skipping review request because/);
});
