import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const user = {
  id: "00000000-0000-4000-8000-000000000039",
  email: "billing-test@example.com",
  email_confirmed_at: "2026-01-01T00:00:00.000Z",
  aud: "authenticated",
  app_metadata: {},
  user_metadata: { onboarding_completed: true },
};

const plans = [
  {
    id: "pro",
    name: "Pro",
    description: "For developers shipping production applications.",
    amount: 2000,
    yearlyAmount: 19200,
    yearlyPriceId: "price_pro_year",
    yearlyDiscountPercent: 20,
    currency: "usd",
    interval: "month",
    checkoutAvailable: true,
    features: ["2,000 Tokens refreshed every week", "Unlimited teams"],
  },
  {
    id: "team",
    name: "Plus",
    description: "For engineering teams sharing repositories and policy.",
    amount: 10000,
    yearlyAmount: 96000,
    yearlyPriceId: "price_team_year",
    yearlyDiscountPercent: 20,
    currency: "usd",
    interval: "month",
    checkoutAvailable: true,
    features: ["Fair-use unlimited Tokens", "Unlimited teams"],
  },
  {
    id: "max",
    name: "Max",
    description:
      "For organizations that need the highest scan and API capacity.",
    amount: 25000,
    yearlyAmount: 240000,
    yearlyPriceId: "price_max_year",
    yearlyDiscountPercent: 20,
    currency: "usd",
    interval: "month",
    checkoutAvailable: true,
    features: [
      "Fair-use unlimited Tokens",
      "Highest API and expensive-action limits",
    ],
  },
];

async function signIn(page: Page) {
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const accessToken = [
    Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url"),
    Buffer.from(JSON.stringify({ sub: user.id, exp: expiresAt })).toString(
      "base64url",
    ),
    "fixture",
  ].join(".");
  const session = {
    access_token: accessToken,
    refresh_token: "fixture-refresh",
    expires_at: expiresAt,
    token_type: "bearer",
    user,
  };
  const supabaseHost = new URL(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://krythiq-test.supabase.co",
  ).hostname.split(".")[0];

  await page.addInitScript(
    ({ cookie, value }) => {
      document.cookie = `${cookie}=${value}; path=/`;
    },
    {
      cookie: `sb-${supabaseHost}-auth-token`,
      value: `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`,
    },
  );
  await page.route("**/auth/v1/user", (route) => route.fulfill({ json: user }));
  await page.route("**/billing**", (route) => {
    if (route.request().resourceType() !== "document") return route.continue();
    return route.fulfill({
      path: resolve(".next/server/app/billing.html"),
      contentType: "text/html",
    });
  });
  await page.route("**/settings**", (route) => {
    if (route.request().resourceType() !== "document") return route.continue();
    return route.fulfill({
      path: resolve(".next/server/app/settings.html"),
      contentType: "text/html",
    });
  });
}

async function stubBillingApis(page: Page, checkoutBodies: unknown[]) {
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/billing/summary") {
      return route.fulfill({
        json: {
          configured: true,
          testMode: true,
          customer: { stripeCustomerId: "cus_test" },
          subscription: {
            status: "active",
            priceId: "price_max_year",
            planName: "Max",
            currentPeriodEnd: "2027-12-27T00:00:00.000Z",
          },
          invoices: [],
        },
      });
    }
    if (pathname === "/api/billing/plans") {
      return route.fulfill({
        json: {
          configured: true,
          testMode: true,
          yearlyDiscountPercent: 20,
          plans,
        },
      });
    }
    if (pathname === "/api/tokens") {
      return route.fulfill({ json: { balance: 500, transactions: [] } });
    }
    if (pathname === "/api/billing/checkout") {
      checkoutBodies.push(request.postDataJSON());
      return route.fulfill({
        json: {
          clientSecret: "cs_test_max_secret",
          publishableKey: "pk_test_billing",
          testMode: true,
        },
      });
    }
    if (pathname === "/api/billing/sync") {
      return route.fulfill({
        json: {
          ok: true,
          session: {
            id: "cs_test_maxsync",
            status: "complete",
            paymentStatus: "paid",
          },
        },
      });
    }
    if (pathname === "/api/settings/load") {
      return route.fulfill({ json: { settings: {}, apiPlan: "max" } });
    }
    if (pathname === "/api/teams/list") {
      return route.fulfill({ json: { teams: [] } });
    }
    if (pathname === "/api/notifications") {
      return route.fulfill({ json: { notifications: [] } });
    }
    return route.fulfill({ json: {} });
  });
}

test("billing page shows Pro, Plus, and Max with the 20 percent yearly discount", async ({
  page,
}) => {
  const checkoutBodies: unknown[] = [];
  await signIn(page);
  await stubBillingApis(page, checkoutBodies);
  await page.goto("/billing");

  await expect(page.getByRole("heading", { name: "Pro" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Plus" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Max" })).toBeVisible();
  await expect(page.getByText("Top tier")).toBeVisible();
  await expect(page.getByText("$250")).toBeVisible();
  await expect(
    page.getByText(
      "Yearly billing is 20% off: Pro $16/mo, Plus $80/mo, Max $200/mo.",
    ),
  ).toBeVisible();

  await page.getByRole("button", { name: "yearly" }).click();
  await expect(page.getByText("$2400")).toBeVisible();
  await expect(page.getByText("20% off").first()).toBeVisible();
});

test("Max checkout posts the max plan id and yearly cycle", async ({
  page,
}) => {
  const checkoutBodies: unknown[] = [];
  await signIn(page);
  await stubBillingApis(page, checkoutBodies);
  await page.goto("/billing");
  await page.getByRole("button", { name: "yearly" }).click();

  const maxCard = page
    .locator("article")
    .filter({ has: page.getByRole("heading", { name: "Max" }) });
  await maxCard.getByRole("button", { name: "Choose plan" }).click();
  await expect.poll(() => checkoutBodies.length).toBe(1);
  expect(checkoutBodies[0]).toEqual({ planId: "max", billingCycle: "yearly" });
});

test("checkout return sync confirms a Max subscription", async ({ page }) => {
  const checkoutBodies: unknown[] = [];
  await signIn(page);
  await stubBillingApis(page, checkoutBodies);
  await page.goto("/billing?checkout=complete&session_id=cs_test_maxsync");
  await expect(
    page.getByText(
      "Payment received. Your plan updates as soon as Stripe confirms the subscription.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Max" })).toBeVisible();
});

test("settings billing shows the Max plan name", async ({ page }) => {
  const checkoutBodies: unknown[] = [];
  await signIn(page);
  await stubBillingApis(page, checkoutBodies);
  await page.goto("/settings?section=billing");
  await expect(page.getByRole("heading", { name: "Billing" })).toBeVisible();
  await expect(page.getByText("Max", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Compare Pro, Plus, and Max. Yearly billing is 20% off."),
  ).toBeVisible();
});
