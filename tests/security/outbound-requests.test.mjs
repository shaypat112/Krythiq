import assert from "node:assert/strict";
import test from "node:test";
import { fetchWithTimeout, validatePublicHttpsUrl } from "../../app/lib/server/outboundRequests.ts";

test("outbound requests reject private and non-HTTPS webhook URLs", async () => {
  for (const value of [
    "http://example.com/webhook",
    "https://localhost/webhook",
    "https://127.0.0.1/webhook",
    "https://[::1]/webhook",
    "https://[::ffff:127.0.0.1]/webhook",
    "https://[::ffff:7f00:1]/webhook",
    "https://[64:ff9b::7f00:1]/webhook",
    "https://[2001:db8::1]/webhook",
    "https://user@example.com/webhook",
    "https://example.com:444/webhook",
  ]) {
    await assert.rejects(() => validatePublicHttpsUrl(value), /Webhook URL/);
  }
});

test("outbound request timeout uses AbortSignal and prevents redirects", async (t) => {
  const originalFetch = globalThis.fetch;
  let observedSignal;
  let observedRedirect;
  globalThis.fetch = async (_input, init) => {
    observedSignal = init.signal;
    observedRedirect = init.redirect;
    return new Response("ok", { status: 200 });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const response = await fetchWithTimeout("https://example.com", {}, 25);
  assert.equal(response.status, 200);
  assert.equal(observedRedirect, "error");
  assert.ok(observedSignal instanceof AbortSignal);
});
