import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const appShell = await readFile(new URL("../components/AppShell.tsx", import.meta.url), "utf8");
const billing = await readFile(new URL("../settings/profile/billing.tsx", import.meta.url), "utf8");
const layout = await readFile(new URL("../settings/layout.tsx", import.meta.url), "utf8");
const usageTable = await readFile(new URL("../../components/billingsdk/usage-table.tsx", import.meta.url), "utf8");
const glass = await readFile(new URL("./glass-surface.ts", import.meta.url), "utf8");
const css = await readFile(new URL("../globals.css", import.meta.url), "utf8");

test("profile dropdown keeps account settings and sign out, without GitHub or Billing items", () => {
  assert.match(appShell, /Account settings/);
  assert.match(appShell, /Sign out/);
  assert.match(appShell, /text-red-500/);
  assert.match(appShell, /hover:bg-red-500\/10/);
  assert.doesNotMatch(appShell, /GitHub offline/);
  assert.doesNotMatch(appShell, /GitHub ready/);
  assert.doesNotMatch(appShell, /href="\/billing"/);
  assert.match(appShell, /href="\/settings\?section=account"/);
});

test("billing settings reuse one glass surface for the sidebar and cards", () => {
  assert.match(glass, /bg-\[#0f1117\]\/55/);
  assert.match(glass, /backdrop-blur-md/);
  assert.match(glass, /border-white\/\[0\.08\]/);
  assert.match(glass, /bg-white\/\[0\.06\]/);
  assert.match(layout, /settings-glass/);
  assert.match(layout, /glassCardClass/);
  assert.match(billing, /glassCardClass/);
  assert.match(billing, /glassControlClass/);
  assert.match(usageTable, /glassControlClass/);
  assert.match(usageTable, /bg-transparent/);
  assert.match(css, /rgba\(15, 17, 23, 0\.55\)/);
  assert.match(css, /backdrop-filter: blur\(12px\)/);
});
