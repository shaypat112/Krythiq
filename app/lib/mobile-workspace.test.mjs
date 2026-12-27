import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  isMobileWorkspacePath,
  onboardingDestination,
} from "./mobile-workspace.ts";

test("phones can open onboarding, invitations, and the simplified workspace", () => {
  for (const path of [
    "/scan",
    "/scan/history",
    "/settings",
    "/billing",
    "/buy-tokens",
    "/reports",
    "/reports/abc",
    "/onboarding",
    "/teams/invitations/accept",
  ]) {
    assert.equal(isMobileWorkspacePath(path), true, path);
  }
});

test("phones still see the desktop notice on workspace pages that need a large screen", () => {
  for (const path of [
    "/dashboard",
    "/profile",
    "/teams",
    "/teams/invitations",
    "/onboarding/extra",
    null,
    undefined,
    "",
  ]) {
    assert.equal(isMobileWorkspacePath(path), false, String(path));
  }
});

test("new phone users finish onboarding into the mobile scan workspace", () => {
  assert.equal(onboardingDestination(null, true), "/scan");
  assert.equal(onboardingDestination("/dashboard", true), "/scan");
  assert.equal(onboardingDestination("/scan", true), "/scan");
  assert.equal(
    onboardingDestination("/teams/invitations/accept?token=abc", true),
    "/teams/invitations/accept?token=abc",
  );
  assert.equal(onboardingDestination("https://evil.example", true), "/scan");
  assert.equal(onboardingDestination("//evil.example", true), "/scan");
});

test("desktop onboarding still continues to the dashboard by default", () => {
  assert.equal(onboardingDestination(null, false), "/dashboard");
  assert.equal(onboardingDestination("/dashboard", false), "/dashboard");
  assert.equal(onboardingDestination("/scan", false), "/scan");
  assert.equal(
    onboardingDestination("/settings?section=account", false),
    "/settings?section=account",
  );
});

test("AppShell uses the shared mobile allowlist instead of a one-off path check", async () => {
  const appShell = await readFile(
    new URL("../components/AppShell.tsx", import.meta.url),
    "utf8",
  );
  assert.match(appShell, /isMobileWorkspacePath/);
  assert.match(
    appShell,
    /<DesktopRequired enabled=\{!isPublicRoute && !isMobileWorkspacePath\(pathname\)\}>/,
  );
});
