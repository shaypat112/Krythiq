import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const user = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "scan-test@example.com",
  email_confirmed_at: "2026-01-01T00:00:00.000Z",
  aud: "authenticated",
  app_metadata: {},
  user_metadata: { onboarding_completed: true },
};
const repos = [
  {
    fullName: "acme/private-widget",
    visibility: "private",
    defaultBranch: "develop",
  },
  {
    fullName: "oss/public-widget",
    visibility: "public",
    defaultBranch: "main",
  },
  {
    fullName: "acme/very-long-repository-name-to-check-small-screen-wrapping",
    visibility: "internal",
    defaultBranch: "main",
  },
];

async function openWorkspace(
  page: Page,
  connection: "connected" | "disconnected" = "connected",
) {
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

  // Use the real prerendered workspace and client bundle. Stub auth in the
  // browser so CI needs no live account and never sends a real token.
  await page.route("**/scan", (route) =>
    route.fulfill({
      path: resolve(".next/server/app/scan.html"),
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
  await page.route("**/api/**", (route) => {
    const { pathname } = new URL(route.request().url());
    const payloads: Record<string, unknown> = {
      "/api/github/status": { status: connection },
      "/api/settings/load": { settings: {} },
      "/api/tokens": { balance: 500 },
      "/api/teams/list": { teams: [] },
      "/api/notifications": { notifications: [] },
    };
    return route.fulfill({ json: payloads[pathname] ?? {} });
  });
}

for (const width of [320, 768]) {
  test(`filters and selects a connected repository at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    await openWorkspace(page);
    await page.route("**/api/github/repos", (route) => {
      expect(route.request().method()).toBe("GET");
      expect(route.request().headers().authorization).toMatch(/^Bearer /);
      return route.fulfill({ json: { repos } });
    });
    await page.goto("/scan");
    await page
      .getByRole("combobox", { name: "Browse GitHub repositories" })
      .click();

    const list = page.getByRole("listbox", { name: "GitHub repositories" });
    await expect(list.getByRole("option")).toHaveCount(3);
    const box = await list.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);

    const search = page.getByRole("combobox", {
      name: "Search GitHub repositories",
    });
    await expect(search).toBeFocused();
    await search.fill("missing");
    await expect(
      page.getByText("No matches. You can enter a repository manually."),
    ).toBeVisible();
    await search.fill("ACME/PRIVATE");
    const option = list.getByRole("option");
    await expect(option).toHaveCount(1);
    await expect(option).toContainText("acme/private-widget");
    await expect(option).toContainText("develop");
    await expect(option.getByText("private", { exact: true })).toBeVisible();
    await search.press("ArrowDown");
    await search.press("Enter");
    await expect(
      page.getByRole("textbox", { name: "GitHub repository" }),
    ).toHaveValue("acme/private-widget");
    await expect(list).toBeHidden();
  });
}

test("allows a manual slug or URL when GitHub is disconnected", async ({
  page,
}) => {
  await openWorkspace(page, "disconnected");
  await page.route("**/api/github/repos", () => {
    throw new Error(
      "A disconnected account should not request the repository list",
    );
  });
  await page.route("**/api/scan/github", (route) =>
    route.fulfill({
      status: 503,
      json: { error: "Scan request captured by test." },
    }),
  );
  await page.goto("/scan");
  await expect(
    page.getByRole("button", { name: "Connect GitHub" }),
  ).toBeVisible();
  await expect(page.getByText("Analysis depth")).toBeVisible();
  await expect(page.getByRole("radio", { name: "standard" })).toBeChecked();

  const input = page.getByRole("textbox", { name: "GitHub repository" });
  for (const value of ["acme/manual", "https://github.com/oss/unlisted.git/"]) {
    await input.fill(value);
    const request = page.waitForRequest("**/api/scan/github");
    await input.press("Enter");
    const payload = (await request).postDataJSON();
    expect(payload.repoUrl).toBe(
      value.startsWith("https:")
        ? "https://github.com/oss/unlisted"
        : "https://github.com/acme/manual",
    );
    expect(payload.options.scanDepth).toBe("standard");
    await expect(
      page.getByText("Scan request captured by test."),
    ).toBeVisible();
  }
});

test("offers manual input through load errors, refresh, and an empty response", async ({
  page,
}) => {
  await openWorkspace(page);
  let calls = 0;
  await page.route("**/api/github/repos", (route) => {
    calls++;
    if (calls === 1)
      return route.fulfill({
        status: 502,
        json: { code: "GITHUB_REPOSITORIES_UNAVAILABLE" },
      });
    return route.fulfill({ json: { repos: calls === 2 ? [] : repos } });
  });
  await page.goto("/scan");
  await expect(
    page.getByText("Couldn't load GitHub repositories.", { exact: false }),
  ).toBeVisible();
  const manual = page.getByRole("textbox", { name: "GitHub repository" });
  await manual.fill("oss/unlisted");
  const refresh = page.getByRole("button", {
    name: "Refresh GitHub repositories",
  });
  await refresh.click();
  await expect(
    page.getByText("No repositories available.", { exact: false }),
  ).toBeVisible();
  await refresh.click();
  await expect(
    page.getByRole("combobox", { name: "Browse GitHub repositories" }),
  ).toBeEnabled();
  await expect(manual).toHaveValue("oss/unlisted");
});
