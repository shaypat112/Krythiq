import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { requireRequestAuth } from "../../app/lib/server/supabaseRest.ts";

const deleteAccount = await readFile(new URL("../../app/api/settings/delete-account/route.ts", import.meta.url), "utf8");
const githubRepos = await readFile(new URL("../../app/api/github/repos/route.ts", import.meta.url), "utf8");
const repoScan = await readFile(new URL("../../app/api/github/repo-scan/route.ts", import.meta.url), "utf8");
const analyze = await readFile(new URL("../../app/api/analyze/route.ts", import.meta.url), "utf8");
const settingsSave = await readFile(new URL("../../app/api/settings/save/route.ts", import.meta.url), "utf8");

test("privileged account deletion verifies the session instead of decoding JWTs", () => {
  assert.match(deleteAccount, /requireVerifiedRequestAuth\(request\)/);
  assert.doesNotMatch(deleteAccount, /decodeUserId/);
  assert.match(deleteAccount, /encodeURIComponent\(userId\)/);
});

test("GitHub connection routes verify auth before loading stored provider tokens", () => {
  assert.match(githubRepos, /requireVerifiedRequestAuth\(request\)/);
  assert.match(githubRepos, /url\.origin === "https:\/\/api\.github\.com"/);
  assert.match(repoScan, /requireVerifiedRequestAuth\(request\)/);
  assert.match(repoScan, /normalizeGitHubRepository/);
});

test("analyze requires authentication and bounds untrusted logs", () => {
  assert.match(analyze, /requireVerifiedRequestAuth/);
  assert.match(analyze, /MAX_ERROR_LOG_CHARS/);
  assert.doesNotMatch(analyze, /MISTRAL_API_KEY is missing/);
});

test("settings writes allowlist profile fields and reject unsafe avatar URLs", () => {
  assert.match(settingsSave, /normalizeHttpsAvatarUrl/);
  assert.match(settingsSave, /normalizeUsername/);
  assert.doesNotMatch(settingsSave, /\.\.\.rest/);
});

test("requireRequestAuth rejects missing credentials before contacting Supabase", async () => {
  await assert.rejects(() => requireRequestAuth(new Request("https://krythiq.test/api/settings/load")), /Unauthorized/);
});
