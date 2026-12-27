import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  isLandingPath,
  isMarketingPath,
  isPublicAppPath,
} from "./public-routes.ts";

test("marketing pages stay public without an account", () => {
  for (const path of [
    "/",
    "/landing-page",
    "/landing-page/preview",
    "/auth",
    "/auth/reset",
  ]) {
    assert.equal(isLandingPath(path) || isMarketingPath(path), true, path);
    assert.equal(isPublicAppPath(path), true, path);
  }
  assert.equal(isLandingPath("/auth"), false);
  assert.equal(isMarketingPath("/"), true);
});

test("referral opt-out and other token or legal pages are public", () => {
  for (const path of [
    "/referrals/opt-out",
    "/cli/connect",
    "/documentation",
    "/documentation/quickstart",
    "/privacy",
    "/terms",
  ]) {
    assert.equal(isPublicAppPath(path), true, path);
  }
});

test("workspace pages still require sign-in", () => {
  for (const path of [
    "/scan",
    "/settings",
    "/dashboard",
    "/referrals",
    "/referrals/opt-out/extra",
    "/onboarding",
    null,
    undefined,
    "",
  ]) {
    assert.equal(isPublicAppPath(path), false, String(path));
  }
});

test("AppShell treats referral opt-out as a public route", async () => {
  const appShell = await readFile(
    new URL("../components/AppShell.tsx", import.meta.url),
    "utf8",
  );
  assert.match(appShell, /isPublicAppPath/);
  assert.match(appShell, /const isPublicRoute = isPublicAppPath\(pathname\)/);
  assert.doesNotMatch(
    appShell,
    /pathname === "\/privacy" \|\| pathname === "\/terms"/,
  );
});

test("opt-out page keeps the signed token and existing invalid-link message", async () => {
  const page = await readFile(
    new URL("../referrals/opt-out/page.tsx", import.meta.url),
    "utf8",
  );
  const client = await readFile(
    new URL("../referrals/opt-out/OptOutClient.tsx", import.meta.url),
    "utf8",
  );
  const api = await readFile(
    new URL("../api/referrals/opt-out/route.ts", import.meta.url),
    "utf8",
  );

  assert.match(page, /searchParams/);
  assert.match(page, /token/);
  assert.match(page, /<OptOutClient token=\{token\} \/>/);
  assert.match(client, /JSON\.stringify\(\{ token \}\)/);
  assert.match(client, /This link is invalid or expired\./);
  assert.match(client, /\/api\/referrals\/opt-out/);
  assert.doesNotMatch(api, /requireRequestAuth|requireVerifiedRequestAuth/);
  assert.match(api, /verifyOptOutToken/);
});
