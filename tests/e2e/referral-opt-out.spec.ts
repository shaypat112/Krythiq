import { expect, test, type Page } from "@playwright/test";

const validToken = "valid-opt-out-token";
const invalidToken = "expired-or-invalid-token";

const signedInUser = {
  id: "00000000-0000-4000-8000-000000000043",
  email: "opt-out-user@example.com",
  email_confirmed_at: "2026-01-01T00:00:00.000Z",
  aud: "authenticated",
  app_metadata: {},
  user_metadata: { onboarding_completed: true, full_name: "Opt Out User" },
};

async function signIn(page: Page) {
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const accessToken = [
    Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url"),
    Buffer.from(
      JSON.stringify({ sub: signedInUser.id, exp: expiresAt }),
    ).toString("base64url"),
    "fixture",
  ].join(".");
  const session = {
    access_token: accessToken,
    refresh_token: "fixture-refresh",
    expires_at: expiresAt,
    token_type: "bearer",
    user: signedInUser,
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
  await page.route("**/auth/v1/user", (route) =>
    route.fulfill({ json: signedInUser }),
  );
}

async function expectNoPageOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const root = document.documentElement;
        return (
          Math.max(root.scrollWidth, document.body.scrollWidth) -
          root.clientWidth
        );
      }),
    )
    .toBeLessThanOrEqual(0);
}

async function expectOptOutPage(page: Page, token: string) {
  await expect(page).toHaveURL(
    new RegExp(`/referrals/opt-out\\?token=${token}$`),
  );
  await expect(
    page.getByRole("heading", { name: "Referral email preferences" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Stop referral emails" }),
  ).toBeVisible();
  await expect(page.getByText("Open Krythiq on a desktop.")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /sign in/i })).toHaveCount(0);
  await expectNoPageOverflow(page);
}

test.describe("signed-out referral opt-out", () => {
  test("lets a signed-out visitor opt out with a valid token", async ({
    page,
  }) => {
    await page.route("**/api/referrals/opt-out", async (route) => {
      const body = route.request().postDataJSON() as { token?: string };
      expect(body.token).toBe(validToken);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      });
    });

    const response = await page.goto(`/referrals/opt-out?token=${validToken}`);
    expect(response?.ok()).toBe(true);
    await expectOptOutPage(page, validToken);

    await page.getByRole("button", { name: "Stop referral emails" }).click();
    await expect(
      page.getByText(
        "You will not receive additional Krythiq referral invitations at this address.",
      ),
    ).toBeVisible();
    await expect(page).toHaveURL(
      new RegExp(`/referrals/opt-out\\?token=${validToken}$`),
    );
  });

  test("shows the invalid-link message for a bad token", async ({
    page,
    request,
  }) => {
    const apiResponse = await request.post("/api/referrals/opt-out", {
      data: { token: invalidToken },
    });
    expect(apiResponse.ok()).toBe(false);

    const response = await page.goto(
      `/referrals/opt-out?token=${invalidToken}`,
    );
    expect(response?.ok()).toBe(true);
    await expectOptOutPage(page, invalidToken);

    await page.getByRole("button", { name: "Stop referral emails" }).click();
    await expect(
      page.getByRole("alert").filter({
        hasText: "This link is invalid or expired.",
      }),
    ).toBeVisible();
    await expect(page).toHaveURL(
      new RegExp(`/referrals/opt-out\\?token=${invalidToken}$`),
    );
  });
});

test.describe("signed-out referral opt-out on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("fits a 390x844 screen and completes a valid opt-out", async ({
    page,
  }) => {
    await page.route("**/api/referrals/opt-out", async (route) => {
      const body = route.request().postDataJSON() as { token?: string };
      expect(body.token).toBe(validToken);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      });
    });

    const response = await page.goto(`/referrals/opt-out?token=${validToken}`);
    expect(response?.ok()).toBe(true);
    await expectOptOutPage(page, validToken);

    const button = page.getByRole("button", { name: "Stop referral emails" });
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    expect(box!.y + box!.height).toBeLessThanOrEqual(844);

    await button.click();
    await expect(
      page.getByText(
        "You will not receive additional Krythiq referral invitations at this address.",
      ),
    ).toBeVisible();
    await expectNoPageOverflow(page);
  });

  test("shows the invalid-link message on a phone", async ({ page }) => {
    await page.route("**/api/referrals/opt-out", async (route) => {
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({
          error: "This opt-out link is invalid or expired.",
        }),
      });
    });

    const response = await page.goto(
      `/referrals/opt-out?token=${invalidToken}`,
    );
    expect(response?.ok()).toBe(true);
    await expectOptOutPage(page, invalidToken);

    await page.getByRole("button", { name: "Stop referral emails" }).click();
    await expect(
      page.getByRole("alert").filter({
        hasText: "This link is invalid or expired.",
      }),
    ).toBeVisible();
    await expectNoPageOverflow(page);
  });
});

test.describe("signed-in referral opt-out on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("does not hide the opt-out form behind the desktop notice", async ({
    page,
  }) => {
    await signIn(page);
    await page.route("**/api/referrals/opt-out", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      });
    });

    const response = await page.goto(`/referrals/opt-out?token=${validToken}`);
    expect(response?.ok()).toBe(true);
    await expectOptOutPage(page, validToken);
    await expect(
      page.getByRole("button", { name: "Open account menu" }),
    ).toBeVisible();
  });
});
