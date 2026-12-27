import assert from "node:assert/strict";
import test from "node:test";
import { apiPlanCatalog, normalizeApiLimits, planFromPriceId } from "./api-rate-limits.ts";

test("limits cannot exceed the active plan", () => {
  assert.deepEqual(
    normalizeApiLimits({ apiRequestsPerMinute: 9999, expensiveRequestsPerMinute: 9999 }, "free"),
    apiPlanCatalog.free.limits,
  );
});

test("users can lower limits within safe minimums", () => {
  assert.deepEqual(
    normalizeApiLimits({ apiRequestsPerMinute: 40, expensiveRequestsPerMinute: 2 }, "pro"),
    { apiRequestsPerMinute: 40, expensiveRequestsPerMinute: 2 },
  );
  assert.deepEqual(
    normalizeApiLimits({ apiRequestsPerMinute: 0, expensiveRequestsPerMinute: 0 }, "pro"),
    { apiRequestsPerMinute: 10, expensiveRequestsPerMinute: 1 },
  );
});

test("invalid settings fall back to plan defaults", () => {
  assert.deepEqual(normalizeApiLimits({}, "team"), apiPlanCatalog.team.limits);
});

test("billing price ids map to configured plans", () => {
  process.env.STRIPE_PRICE_PRO = "price_pro_test";
  process.env.STRIPE_PRICE_TEAM = "price_team_test";
  process.env.STRIPE_PRICE_MAX = "price_max_test";
  process.env.STRIPE_PRICE_PRO_YEARLY = "price_pro_year_test";
  process.env.STRIPE_PRICE_TEAM_YEARLY = "price_team_year_test";
  process.env.STRIPE_PRICE_MAX_YEARLY = "price_max_year_test";
  assert.equal(planFromPriceId("price_pro_test"), "pro");
  assert.equal(planFromPriceId("price_pro_year_test"), "pro");
  assert.equal(planFromPriceId("price_team_test"), "team");
  assert.equal(planFromPriceId("price_team_year_test"), "team");
  assert.equal(planFromPriceId("price_max_test"), "max");
  assert.equal(planFromPriceId("price_max_year_test"), "max");
  assert.equal(planFromPriceId("unknown"), "free");
});

test("Max has higher API limits than Plus", () => {
  assert.equal(apiPlanCatalog.max.limits.apiRequestsPerMinute > apiPlanCatalog.team.limits.apiRequestsPerMinute, true);
  assert.equal(apiPlanCatalog.max.limits.expensiveRequestsPerMinute > apiPlanCatalog.team.limits.expensiveRequestsPerMinute, true);
  assert.deepEqual(normalizeApiLimits({}, "max"), apiPlanCatalog.max.limits);
});
