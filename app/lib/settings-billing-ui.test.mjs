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

test("billing settings keep clear card surfaces and translucent controls", () => {
  assert.match(glass, /bg-transparent/);
  assert.match(glass, /border-white\/\[0\.08\]/);
  assert.match(glass, /bg-white\/\[0\.06\]/);
  assert.match(layout, /settings-glass/);
  assert.match(billing, /glassCardClass/);
  assert.match(billing, /glassControlClass/);
  assert.match(usageTable, /glassControlClass/);
  assert.match(usageTable, /bg-transparent/);
  assert.match(css, /\.settings-glass \.glass-card,[\s\S]*?background-color: transparent;/);
  assert.doesNotMatch(css, /rgba\(15, 17, 23, 0\.55\)/);
});

test("settings cards stay fully transparent", async () => {
  const primitives = await readFile(new URL("../settings/profile/primitives.tsx", import.meta.url), "utf8");
  assert.match(css, /\.settings-surfaces \{[\s\S]*?--card: transparent;/);
  assert.match(css, /\.settings-surfaces :is\(\.bg-card, \[data-slot="card"\], \.glass-card\)/);
  assert.match(primitives, /rounded-2xl border border-border bg-transparent/);
});

test("settings, docs, and workspace sidebars stay fully transparent", async () => {
  const docs = await readFile(new URL("../documentation/layout.tsx", import.meta.url), "utf8");
  const scan = await readFile(new URL("../scan/layout.tsx", import.meta.url), "utf8");
  assert.match(css, /\.section-sidebar \{[\s\S]*?background-color: transparent;/);
  assert.match(css, /\.clear-navigation \{[\s\S]*?background-color: transparent;/);
  assert.match(css, /\.settings-glass \.section-sidebar \{[\s\S]*?background-color: transparent;/);
  assert.match(layout, /section-sidebar clear-navigation[\s\S]*bg-transparent/);
  assert.match(docs, /section-sidebar clear-navigation[\s\S]*bg-transparent/);
  assert.match(scan, /section-sidebar[\s\S]*bg-transparent/);
  assert.doesNotMatch(layout, /glassCardClass/);
  assert.doesNotMatch(scan, /backdrop-blur/);
});
