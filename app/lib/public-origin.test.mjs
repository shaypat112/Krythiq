import assert from "node:assert/strict";
import test from "node:test";
import { normalizeDisplayName, normalizeHttpsAvatarUrl, normalizeUsername, publicAppOrigin } from "./public-origin.ts";

test("avatar URLs must be credential-free HTTPS addresses", () => {
  assert.equal(normalizeHttpsAvatarUrl("https://avatars.githubusercontent.com/u/1"), "https://avatars.githubusercontent.com/u/1");
  assert.equal(normalizeHttpsAvatarUrl("http://example.com/avatar.png"), null);
  assert.equal(normalizeHttpsAvatarUrl("javascript:alert(1)"), null);
  assert.equal(normalizeHttpsAvatarUrl("https://user:pass@example.com/a.png"), null);
});

test("usernames and display names are bounded", () => {
  assert.equal(normalizeUsername("jane_smith"), "jane_smith");
  assert.equal(normalizeUsername("no"), null);
  assert.equal(normalizeUsername("bad name"), null);
  assert.equal(normalizeDisplayName("  Jane Smith  ", 200), "Jane Smith");
});

test("production auth links require a configured public origin", () => {
  const previousEnv = process.env.NODE_ENV;
  const previousSite = process.env.NEXT_PUBLIC_SITE_URL;
  process.env.NODE_ENV = "production";
  delete process.env.NEXT_PUBLIC_SITE_URL;
  assert.throws(() => publicAppOrigin(new Request("https://evil.example/auth")), /NEXT_PUBLIC_SITE_URL/);
  process.env.NEXT_PUBLIC_SITE_URL = "https://www.krythiq.dev/app";
  assert.equal(publicAppOrigin(new Request("https://evil.example/auth")), "https://www.krythiq.dev");
  process.env.NODE_ENV = previousEnv;
  if (previousSite === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
  else process.env.NEXT_PUBLIC_SITE_URL = previousSite;
});
