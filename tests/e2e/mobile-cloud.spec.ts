import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const user = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "mobile-test@example.com",
  email_confirmed_at: "2026-01-01T00:00:00.000Z",
  aud: "authenticated",
  app_metadata: {},
  user_metadata: { onboarding_completed: true, full_name: "Mobile Tester" },
};

async function signIn(page: Page, path: string) {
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

  const pathname = path.split("?")[0];
  await page.route(
    (url) => url.pathname === pathname,
    (route) =>
      route.fulfill({
        path: resolve(`.next/server/app${pathname}.html`),
        contentType: "text/html",
      }),
  );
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
}

test.describe("mobile workspace and cloud terminal", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("keeps scan navigation simple and tappable", async ({ page }) => {
    await signIn(page, "/scan");
    await page.route("**/api/**", (route) => {
      const { pathname } = new URL(route.request().url());
      const payloads: Record<string, unknown> = {
        "/api/github/status": { status: "disconnected" },
        "/api/settings/load": { settings: {} },
        "/api/tokens": { balance: 500 },
        "/api/teams/list": { teams: [] },
        "/api/notifications": { notifications: [] },
      };
      return route.fulfill({ json: payloads[pathname] ?? {} });
    });
    await page.goto("/scan");
    const primaryNav = page.getByRole("navigation", {
      name: "Mobile navigation",
    });
    for (const label of ["Scan", "Reports", "Docs", "Settings"]) {
      const link = primaryNav.getByRole("link", { name: label });
      await expect(link).toBeVisible();
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(
        44,
      );
    }
    await expect(
      primaryNav.getByRole("link", { name: "Scan" }),
    ).toHaveAttribute("aria-current", "page");
    const nav = page.getByRole("navigation", { name: "Scan workspace" });
    await expect(nav.getByRole("link", { name: "New scan" })).toBeVisible();
    const start = await nav
      .getByRole("link", { name: "New scan" })
      .boundingBox();
    expect(start?.height ?? 0).toBeGreaterThanOrEqual(44);
    await expect(
      page.getByRole("textbox", { name: "GitHub repository" }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
  });

  test("retries Mobile Cloud after a load failure", async ({ page }) => {
    await signIn(page, "/settings");
    let connectAttempts = 0;
    await page.route("**/api/**", async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/api/cloud/connect") {
        connectAttempts += 1;
        if (connectAttempts === 1) {
          return route.fulfill({
            status: 503,
            json: { error: "Unable to load cloud status." },
          });
        }
        return route.fulfill({
          json: {
            connected: true,
            origin: "http://127.0.0.1:5191",
            plan: "free",
            balance: 120,
            tokens: [],
          },
        });
      }
      if (pathname === "/api/cloud/tokens") {
        return route.fulfill({ json: { tokens: [] } });
      }
      const payloads: Record<string, unknown> = {
        "/api/settings/load": {
          settings: { fullName: "Mobile Tester", username: "mobile" },
        },
        "/api/tokens": { balance: 120, costs: {}, transactions: [] },
        "/api/teams/list": { teams: [] },
        "/api/notifications": { notifications: [] },
      };
      return route.fulfill({ json: payloads[pathname] ?? {} });
    });
    await page.goto("/settings?section=mobile");
    await expect(page.getByText("Unable to load cloud status.")).toBeVisible();
    await page.getByRole("button", { name: "Retry" }).tap();
    await expect(page.getByText("Cloud connection")).toBeVisible();
    await expect(page.getByText("120 Tokens")).toBeVisible();
  });

  test("shows Mobile Cloud terminal connect in account settings", async ({
    page,
  }) => {
    await signIn(page, "/settings");
    await page.route("**/api/**", async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/api/cloud/connect") {
        return route.fulfill({
          json: {
            connected: true,
            origin: "http://127.0.0.1:5191",
            plan: "free",
            balance: 120,
            tokens: [],
            recentScans: [],
            actions: ["status", "tokens", "scans", "whoami", "scan"],
          },
        });
      }
      if (
        pathname === "/api/cloud/tokens" &&
        route.request().method() === "GET"
      ) {
        return route.fulfill({ json: { tokens: [] } });
      }
      if (
        pathname === "/api/cloud/tokens" &&
        route.request().method() === "POST"
      ) {
        return route.fulfill({
          status: 201,
          json: {
            token: `kry_cloud_${"b".repeat(43)}`,
            record: {
              id: "11111111-1111-4111-8111-111111111111",
              label: "My phone",
              prefix: "kry_cloud_bbbb",
              createdAt: new Date().toISOString(),
              lastUsedAt: null,
              revokedAt: null,
            },
          },
        });
      }
      if (pathname === "/api/terminal/exec") {
        return route.fulfill({
          json: { command: "status", connected: true, balance: 120 },
        });
      }
      const payloads: Record<string, unknown> = {
        "/api/settings/load": {
          settings: { fullName: "Mobile Tester", username: "mobile" },
        },
        "/api/tokens": { balance: 120, costs: {}, transactions: [] },
        "/api/teams/list": { teams: [] },
        "/api/notifications": { notifications: [] },
      };
      return route.fulfill({ json: payloads[pathname] ?? {} });
    });
    await page.goto("/settings?section=mobile");
    await expect(
      page.getByRole("heading", { name: "Mobile & Cloud Terminal" }),
    ).toBeVisible();
    await expect(page.getByText("Cloud connection")).toBeVisible();
    await expect(page.getByText("120 Tokens")).toBeVisible();
    await expect(
      page.getByText(
        "No cloud tokens yet. Create a token to pair this phone or a mobile terminal.",
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Confirm code" }),
    ).toBeDisabled();
    await page.getByPlaceholder("ABCD-EFGH").fill("IIII-0000");
    await expect(
      page.getByRole("button", { name: "Confirm code" }),
    ).toBeDisabled();
    await page.getByRole("button", { name: "Create token" }).tap();
    await expect(
      page.getByText("Copy this token now. It will not be shown again."),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Copy token" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "status" }).tap();
    await expect(page.getByText('"balance": 120')).toBeVisible();
    const settingsNav = page.getByRole("combobox", {
      name: "Settings sections",
    });
    await expect(settingsNav).toBeVisible();
    expect(
      (await settingsNav.boundingBox())?.height ?? 0,
    ).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
  });
});
