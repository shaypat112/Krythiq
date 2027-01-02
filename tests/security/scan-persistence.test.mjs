import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { compileFunction } from "node:vm";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

// Exercise the actual API and scan handler together while replacing external
// providers and persistence at their boundaries.
const mocks = {
  "next/server": `export const NextResponse = { json: (body, init) => Response.json(body, init) };`,
  "@/app/lib/server/requestAuth": `export const requireVerifiedRequestAuth = async () => ({ userId: 'user-1', accessToken: 'token' });`,
  "@/app/lib/server/supabaseRest": `
    export class RequestAuthError extends Error { constructor(message, status = 401) { super(message); this.status = status; } }
    export const getSupabaseEnv = () => ({ url: 'https://test.invalid', anonKey: 'test' });
    export const decodeUserId = () => 'user-1';
    export const extractSelectedTeamId = () => null;
    export const requireRequestAuth = async () => ({ userId: 'user-1', accessToken: 'token' });
    export const supabaseFetch = async (_env, path, options = {}) => {
      if (path.startsWith('user_settings?')) return Response.json([]);
      if (path === 'scan_history' && options.method === 'POST') {
        globalThis.__scanPersistence.inserts.push(JSON.parse(options.body));
        return globalThis.__scanPersistence.response();
      }
      throw new Error('Unexpected database request: ' + path);
    };`,
  "@/app/lib/server/tokenLedger": `
    export const readIdempotencyKey = () => 'key-1';
    export const reserveTokenUsage = async () => ({ usage_status: 'pending', reservation_created: true, token_cost: 10, balance: 90 });
    export const completeTokenUsage = async () => { globalThis.__scanPersistence.completed++; return 90; };
    export const refundTokenUsage = async () => { globalThis.__scanPersistence.refunded++; return 100; };`,
  "@/app/lib/server/githubConnection": `export const resolveScanGitHubToken = async () => undefined;`,
  "@/app/services/githubScanner": `export const runGitHubScanWithToken = async () => ({ repoUrl: 'https://github.com/a/b', repoName: 'a/b', findings: [], profile: {}, systemDesign: {}, publicRepository: false, aiFiles: [], codeGraph: null, coverage: {}, scanDepth: 'standard', revision: {}, comparison: null });`,
  "@/app/lib/server/firecrawl": `export const fetchPublicRepositoryContext = async () => null;`,
  "@/app/lib/server/mistral-scan": `export const generateScanIntelligence = async () => null;`,
  "@/app/lib/server/grok-ui-review": `export const generateGrokUiReview = async () => null;`,
  "@/app/lib/server/semantic-similarity": `export const generateSemanticSimilarityReview = async () => [];`,
  "@/app/lib/server/webhooks": `export const deliverWebhooks = async (_env, _token, options) => { globalThis.__scanPersistence.events.push(options.event); };`,
  "@/app/lib/server/notifications": `export const createNotification = async (options) => { globalThis.__scanPersistence.notifications.push(options.type); };`,
  "@/app/lib/server/activity": `export const logActivity = async () => { globalThis.__scanPersistence.activity++; };`,
  "@/app/lib/server/retention": `export const purgeUserData = async () => { globalThis.__scanPersistence.purges++; };`,
  "@/app/lib/server/logger": `export const logServerInfo = () => {}; export const logServerError = () => {};`,
};

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL("../../app/api/scan/github/route.ts", import.meta.url))],
  bundle: true,
  platform: "node",
  format: "cjs",
  packages: "external",
  write: false,
  plugins: [{
    name: "provider-boundaries",
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => mocks[args.path] ? { path: args.path, namespace: "test-mock" } : null);
      build.onLoad({ filter: /.*/, namespace: "test-mock" }, (args) => ({ contents: mocks[args.path], loader: "js" }));
    },
  }],
});
const scannerModule = { exports: {} };
compileFunction(outputFiles[0].text, ["require", "module"])(createRequire(import.meta.url), scannerModule);

function fixture(response) {
  const state = { response, inserts: [], completed: 0, refunded: 0, events: [], notifications: [], activity: 0, purges: 0 };
  globalThis.__scanPersistence = state;
  return state;
}

function scanRequest(events = false) {
  return new Request("https://krythiq.test/api/scan/github", {
    method: "POST",
    headers: { "content-type": "application/json", ...(events ? { accept: "text/event-stream" } : {}) },
    body: JSON.stringify({ repoUrl: "https://github.com/a/b", scanTier: "mid" }),
  });
}

for (const events of [false, true]) {
  test(`a rejected scan-history insert refunds without reporting completion (${events ? "stream" : "JSON"})`, async () => {
    const state = fixture(() => Response.json({ error: "database unavailable" }, { status: 503 }));
    const response = await scannerModule.exports.POST(scanRequest(events));
    const body = events ? await response.text() : await response.json();
    if (events) {
      assert.match(body, /event: error/);
      assert.doesNotMatch(body, /event: complete/);
    } else {
      assert.equal(response.status, 500);
      assert.deepEqual(body, { error: "Scan failed." });
    }
    assert.equal(state.inserts.length, 1);
    assert.equal(state.inserts[0].user_id, "user-1");
    assert.equal(state.completed, 0);
    assert.equal(state.refunded, 1);
    assert.ok(!state.events.includes("scan.completed"));
    assert.deepEqual(state.notifications, []);
    assert.equal(state.activity, 0);
    assert.equal(state.purges, 0);
  });
}

test("an empty insert representation is not reported as a saved scan", async () => {
  const state = fixture(() => Response.json([], { status: 201 }));
  const response = await scannerModule.exports.POST(scanRequest());
  assert.equal(response.status, 500);
  assert.equal(state.completed, 0);
  assert.equal(state.refunded, 1);
  assert.ok(!state.events.includes("scan.completed"));
});

test("a stored scan is completed and emits its durable identifier", async () => {
  const state = fixture(() => Response.json([{ id: "scan-1" }], { status: 201 }));
  const response = await scannerModule.exports.POST(scanRequest());
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.scan.id, "scan-1");
  assert.equal(state.completed, 1);
  assert.equal(state.refunded, 0);
  assert.ok(state.events.includes("scan.completed"));
  assert.ok(state.notifications.includes("scan.completed"));
});
