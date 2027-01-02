import assert from "node:assert/strict";
import test from "node:test";
import { searchFirecrawl } from "../src/research/firecrawl.ts";

test("sends only the confirmed explicit query and returns bounded attributed results", async () => {
  let request;
  const fakeFetch = async (url, init) => {
    request = { url, init, body: JSON.parse(init.body) };
    return Response.json({ success: true, creditsUsed: 2, data: { web: [
      { title: "\u001b[31mOfficial\u202e docs\u001b[0m", url: "https://example.org/docs", description: "Reference\ntext" },
      { title: "duplicate", url: "https://example.org/docs" },
      { title: "unsafe", url: "javascript:alert(1)" },
      { title: "credentials", url: "https://user:secret@example.org/" },
      { title: "spoofed", url: "https://example.org/%E2%80%AEhidden" },
    ] } });
  };
  const results = await searchFirecrawl("  React hooks  ", "test-key", fakeFetch);
  assert.equal(request.url, "https://api.firecrawl.dev/v2/search");
  assert.equal(request.init.redirect, "error");
  assert.deepEqual(request.body, { query: "React hooks", limit: 5, sources: [{ type: "web" }], lane: "instant", timeout: 10000, highlights: false });
  assert.deepEqual(results, { creditsUsed: 2, results: [{ title: "Official docs", url: "https://example.org/docs", description: "Reference text" }] });
});

test("rejects invalid queries, missing credentials, provider failures and oversized responses", async () => {
  let calls = 0;
  const unexpected = async () => { calls++; return Response.json({}); };
  await assert.rejects(searchFirecrawl("bad\nquery", "key", unexpected), /query must/i);
  await assert.rejects(searchFirecrawl("query", "", unexpected), /FIRECRAWL_API_KEY/);
  assert.equal(calls, 0);
  await assert.rejects(searchFirecrawl("query", "key", async () => new Response("private provider message", { status: 429 })), /HTTP 429/);
  await assert.rejects(searchFirecrawl("query", "key", async () => Response.json({ success: true, data: { web: [] }, padding: "x".repeat(300_000) })), /size limit/);
  await assert.rejects(searchFirecrawl("query", "key", async () => Response.json({ success: false })), /invalid search response/);
  assert.deepEqual(await searchFirecrawl("query", "key", async () => Response.json({ success: true, data: { web: [] } })), { results: [], creditsUsed: null });
});
