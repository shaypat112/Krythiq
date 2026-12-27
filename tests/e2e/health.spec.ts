import { expect, test } from "@playwright/test";

test("health endpoint reports readiness without leaking secrets", async ({
  request,
}) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.service).toBe("krythiq");
  expect(body.ready).toBe(true);
  expect(["ok", "degraded"]).toContain(body.status);
  expect(body.checks.supabase.publicConfig).toBe("ok");
  const serialized = JSON.stringify(body);
  expect(serialized).not.toMatch(/sk_(?:test|live)_|pk_(?:test|live)_|whsec_/i);
  expect(serialized).not.toMatch(/service.role/i);
});
