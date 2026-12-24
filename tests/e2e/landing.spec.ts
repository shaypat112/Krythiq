import { expect, test, type Locator, type Page } from "@playwright/test";

async function bounds(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Expected a visible element with layout bounds");
  return box;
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

for (const width of [320, 375, 390, 430, 768]) {
  test.describe(`landing at ${width}px`, () => {
    test.use({
      viewport: { width, height: width === 390 ? 844 : 812 },
      hasTouch: true,
      isMobile: true,
    });

    test("keeps the headline, controls, and sections within the viewport", async ({
      page,
    }) => {
      const response = await page.goto("/");
      expect(response?.ok()).toBe(true);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));

      const header = page.getByRole("banner");
      const brand = await bounds(header.getByRole("link", { name: "Krythiq" }));
      const docs = await bounds(header.getByRole("link", { name: "Docs" }));
      const getStarted = await bounds(
        header.getByRole("link", { name: "Get Started" }),
      );
      for (const control of [brand, docs, getStarted]) {
        expect(control.width).toBeGreaterThanOrEqual(44);
        expect(control.height).toBeGreaterThanOrEqual(44);
        expect(control.x).toBeGreaterThanOrEqual(16);
        expect(control.x + control.width).toBeLessThanOrEqual(width - 16);
      }
      expect(brand.y + brand.height / 2).toBeCloseTo(
        docs.y + docs.height / 2,
        0,
      );
      expect(docs.x + docs.width).toBeLessThanOrEqual(getStarted.x);

      const hero = page.getByRole("region", {
        name: "Find what to fix before you ship.",
      });
      const headline = hero.getByRole("heading", { level: 1 });
      await expect(headline).toHaveText("Find what to fix before you ship.");
      const textRects = await headline.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return Array.from(range.getClientRects(), ({ left, right }) => ({
          left,
          right,
        }));
      });
      for (const rect of textRects) {
        expect(rect.left).toBeGreaterThanOrEqual(0);
        expect(rect.right).toBeLessThanOrEqual(width);
      }
      await expect(
        hero.getByRole("link", { name: "Get Started" }).last(),
      ).toBeVisible();
      const explore = hero.getByRole("link", { name: "Explore a report" });
      await expect(explore).toBeVisible();
      const report = page.getByRole("region", { name: "Example scan report" });
      expect((await bounds(report)).y).toBeGreaterThan(
        (await bounds(explore)).y,
      );

      const row = report
        .getByRole("listitem")
        .filter({ hasText: "Sequential requests" });
      const card = await bounds(report);
      const finding = await bounds(row);
      expect(finding.x).toBeGreaterThanOrEqual(card.x);
      expect(finding.x + finding.width).toBeLessThanOrEqual(
        card.x + card.width,
      );

      const useCases = page.getByRole("region", { name: "Use cases" });
      const headings = useCases.getByRole("heading", { level: 3 });
      await expect(headings).toHaveCount(4);
      const first = await bounds(headings.first());
      const second = await bounds(headings.nth(1));
      if (width < 640) {
        expect(second.y).toBeGreaterThan(first.y);
        expect(second.x).toBe(first.x);
      } else {
        expect(second.x).toBeGreaterThan(first.x);
      }

      const workflow = page.getByRole("region", { name: "How it works" });
      await expect(workflow.getByRole("listitem")).toHaveCount(3);
      const cli = page.getByRole("region", {
        name: "Review code from your MacBook.",
      });
      await expect(
        cli.getByRole("link", { name: "Install the CLI" }),
      ).toBeVisible();
      const scanOnWeb = cli.getByRole("link", { name: "Scan on the web" });
      const terminal = cli.getByText("npm install -g krythiq@latest", {
        exact: true,
      });
      expect((await bounds(terminal)).y).toBeGreaterThan(
        (await bounds(scanOnWeb)).y,
      );
      await expect(
        cli.getByText("krythiq scan .", { exact: true }),
      ).toBeVisible();
      const footer = page.getByRole("contentinfo");
      for (const label of ["Docs", "Privacy", "Terms", "GitHub"]) {
        await expect(footer.getByRole("link", { name: label })).toBeVisible();
      }
      await expect(
        footer.getByRole("button", { name: "Connect" }),
      ).toBeVisible();
      await expect(footer.getByText(/© \d{4} Krythiq/)).toBeVisible();
      await expectNoPageOverflow(page);
    });

    test("switches all four report views without moving the page sideways", async ({
      page,
    }) => {
      await page.goto("/");
      const report = page.getByRole("region", { name: "Example scan report" });
      const tabs = report.getByRole("tablist", {
        name: "Example report views",
      });
      const views = [
        ["Evidence", "Potential credential in source"],
        ["Stack", "TypeScript"],
        ["AI summary", "Suggested priority"],
        ["Findings", "Sequential requests in dashboard"],
      ];
      for (const [name, text] of views) {
        const tab = tabs.getByRole("tab", { name, exact: true });
        await tab.scrollIntoViewIfNeeded();
        await tab.tap();
        await expect(tab).toHaveAttribute("aria-selected", "true");
        const tabBounds = await bounds(tab);
        expect(tabBounds.x).toBeGreaterThanOrEqual(0);
        expect(tabBounds.x + tabBounds.width).toBeLessThanOrEqual(width);
        await expect(report.getByRole("tabpanel", { name })).toContainText(
          text,
        );
        await expectNoPageOverflow(page);
      }
    });
  });
}

test("keeps the desktop hero layout and supports mouse and keyboard tabs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const heading = await bounds(page.getByRole("heading", { level: 1 }));
  const report = page.getByRole("region", { name: "Example scan report" });
  expect((await bounds(report)).x).toBeGreaterThan(heading.x + heading.width);
  const evidence = report.getByRole("tab", { name: "Evidence" });
  await evidence.click();
  await expect(evidence).toHaveAttribute("aria-selected", "true");
  await evidence.press("ArrowRight");
  await expect(report.getByRole("tabpanel", { name: "Stack" })).toContainText(
    "TypeScript",
  );
  await expectNoPageOverflow(page);
});
