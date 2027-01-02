import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
const requestRoute = await readFile(
  new URL("../api/tokens/requests/route.ts", import.meta.url),
  "utf8",
);
const referralRoute = await readFile(new URL("../api/referrals/route.ts", import.meta.url), "utf8");
const tokenSource = await readFile(new URL("./tokens.ts", import.meta.url), "utf8");
const tokenLedgerSource = await readFile(new URL("./server/tokenLedger.ts", import.meta.url), "utf8");
const entitlementSource = await readFile(new URL("./server/plan-entitlements.ts", import.meta.url), "utf8");

test("all paid actions have positive server-defined integer costs", () => {
  const costs = [...tokenSource.matchAll(/cost:\s*(\d+)/g)].map((match) => Number(match[1]));
  assert.ok(costs.length >= 10);
  assert.equal(costs.every((cost) => Number.isInteger(cost) && cost > 0), true);
});

test("retired workflow pricing is disabled without deleting historical references", () => {
  assert.doesNotMatch(tokenSource, /agent_prompt:|draft_patch:/);
});

test("paid plan Token allowances are server-enforced and rate limited", () => {
  assert.match(entitlementSource, /weeklyTokens: 2_000/);
  assert.match(entitlementSource, /unlimitedTokens: true/);
  assert.match(entitlementSource, /max: \{ label: "Max"/);
  assert.match(entitlementSource, /expensiveActionsPerMinute: 120/);
  assert.match(entitlementSource, /maxOwnedTeams: 2/);
  assert.match(tokenLedgerSource, /weekly:\$\{entitlements\.plan\}/);
  assert.match(tokenLedgerSource, /fair-use limit reached/);
  assert.match(tokenLedgerSource, /status: 429/);
});

test("repository scan tiers use the required fixed prices", () => {
  assert.match(tokenSource, /scan_low: .*cost: 30/);
  assert.match(tokenSource, /scan_mid: .*cost: 50/);
  assert.match(tokenSource, /scan_high: .*cost: 70/);
});

test("referral requests reject self/disposable addresses and apply three rate-limit dimensions", () => {
  assert.match(referralRoute, /email === normalizeReferralEmail\(user\.email\)/);
  assert.match(referralRoute, /isDisposableEmail\(email\)/);
  assert.match(referralRoute, /userCount >= 5 \|\| emailCount >= 3 \|\| ipCount >= 20/);
  assert.match(referralRoute, /If this address is eligible, an invitation will be sent\./);
});

test("only the verified shaypat112 GitHub identity can review Token requests", () => {
  assert.match(requestRoute, /const tokenAdminLogin = "shaypat112"/);
  assert.match(requestRoute, /extractVerifiedGitHubLogin\(authUser\).*tokenAdminLogin/s);
  assert.match(requestRoute, /if \(!isAdmin\)[\s\S]*Admin access required/);
  assert.doesNotMatch(requestRoute, /profile.*username.*isAdmin/i);
});

// Removing only navigation must not leave billable or automated routes reachable.
test("retired scan pages and workflow APIs are absent", async () => {
  for (const path of [
    "../scan/fixes/page.tsx",
    "../scan/readiness/page.tsx",
    "../api/workflow/agent-prompts/route.ts",
    "../api/workflow/draft-patch/route.ts",
    "./server/workflow-scans.ts",
  ]) {
    await assert.rejects(access(new URL(path, import.meta.url)), { code: "ENOENT" });
  }
  const navigation = await readFile(new URL("../scan/layout.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(navigation, /\/scan\/(fixes|readiness)/);
});
