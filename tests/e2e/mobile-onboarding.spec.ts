import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

type FixtureUser = {
  id: string;
  email: string;
  email_confirmed_at: string;
  aud: string;
  app_metadata: Record<string, unknown>;
  user_metadata: Record<string, unknown>;
};

function newUser(onboardingCompleted: boolean): FixtureUser {
  return {
    id: "00000000-0000-4000-8000-000000000042",
    email: "new-mobile@example.com",
    email_confirmed_at: "2026-01-01T00:00:00.000Z",
    aud: "authenticated",
    app_metadata: {},
    user_metadata: {
      onboarding_completed: onboardingCompleted,
      full_name: "New Mobile User",
    },
  };
}

async function signIn(page: Page, path: string, user: FixtureUser) {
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
    (route) => {
      if (route.request().resourceType() !== "document") {
        return route.continue();
      }
      return route.fulfill({
        path: resolve(`.next/server/app${pathname}.html`),
        contentType: "text/html",
      });
    },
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
  await page.route("**/auth/v1/user", async (route) => {
    if (route.request().method() === "PUT") {
      const body = (route.request().postDataJSON() ?? {}) as {
        data?: Record<string, unknown>;
      } & Record<string, unknown>;
      const metadata =
        body.data && typeof body.data === "object" ? body.data : body;
      user.user_metadata = {
        ...user.user_metadata,
        ...metadata,
      };
      return route.fulfill({ json: user });
    }
    return route.fulfill({ json: user });
  });
  await page.route("**/api/**", (route) => {
    const { pathname: apiPath } = new URL(route.request().url());
    const payloads: Record<string, unknown> = {
      "/api/github/status": { status: "disconnected" },
      "/api/settings/load": { settings: {} },
      "/api/tokens": { balance: 500 },
      "/api/teams/list": { teams: [] },
      "/api/notifications": { notifications: [] },
    };
    return route.fulfill({ json: payloads[apiPath] ?? {} });
  });
}

async function expectNoDesktopGate(page: Page) {
  await expect(page.getByText("Open Krythiq on a desktop.")).toHaveCount(0);
}

async function expectNoOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
}

test.describe("mobile onboarding for new users", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("lets a new phone user finish setup and reach scan", async ({
    page,
  }) => {
    const user = newUser(false);
    await signIn(page, "/onboarding", user);
    await page.route(
      (url) => url.pathname === "/scan",
      (route) => {
        if (route.request().resourceType() !== "document") {
          return route.continue();
        }
        return route.fulfill({
          path: resolve(".next/server/app/scan.html"),
          contentType: "text/html",
        });
      },
    );

    await page.goto("/onboarding");
    await expectNoDesktopGate(page);
    await expect(
      page.getByRole("heading", {
        name: "Make Krythiq useful from your first scan.",
      }),
    ).toBeVisible();

    const personal = page.getByRole("button", { name: /Personal/ });
    await personal.tap();
    expect((await personal.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(
      44,
    );

    await page.getByRole("button", { name: "New to development" }).tap();
    await page.getByRole("button", { name: "Scan my first repository" }).tap();

    const continueButton = page.getByRole("button", {
      name: "Continue to Krythiq",
    });
    await expect(continueButton).toBeVisible();
    expect(
      (await continueButton.boundingBox())?.height ?? 0,
    ).toBeGreaterThanOrEqual(44);
    await expectNoOverflow(page);

    const updateUser = page.waitForResponse(
      (response) =>
        response.url().includes("/auth/v1/user") &&
        response.request().method() === "PUT",
    );
    await continueButton.tap();
    await updateUser;
    expect(user.user_metadata.onboarding_completed).toBe(true);

    // Client-side redirects are intercepted as documents in this fixture suite,
    // so open the post-onboarding scan page the same way a phone user would.
    await page.goto("/scan");
    await expectNoDesktopGate(page);
    await expect(
      page.getByRole("textbox", { name: "GitHub repository" }),
    ).toBeVisible();
    await expectNoOverflow(page);
  });

  test("lets an invited teammate accept a team invite on a phone", async ({
    page,
  }) => {
    const user = newUser(true);
    await signIn(page, "/teams/invitations/accept", user);
    await page.route("**/api/teams/invitations/accept", (route) =>
      route.fulfill({ json: { team: { name: "Acme Labs" } } }),
    );

    await page.goto("/teams/invitations/accept?token=invite-token");
    await expectNoDesktopGate(page);
    await expect(page.getByText("Invitation accepted")).toBeVisible();
    await expect(page.getByText("You joined Acme Labs.")).toBeVisible();
    const openWorkspace = page.getByRole("button", { name: "Open workspace" });
    await expect(openWorkspace).toBeVisible();
    expect(
      (await openWorkspace.boundingBox())?.height ?? 0,
    ).toBeGreaterThanOrEqual(44);
    await expectNoOverflow(page);
  });
});
