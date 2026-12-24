import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { compileFunction } from "node:vm";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL("../services/githubScanner.ts", import.meta.url))],
  bundle: true,
  platform: "node",
  format: "cjs",
  packages: "external",
  write: false,
});
const scannerModule = { exports: {} };
compileFunction(outputFiles[0].text, ["require", "module"])(createRequire(import.meta.url), scannerModule);
const { runGitHubScanWithToken } = scannerModule.exports;

const repoUrl = "https://github.com/example/project";
const apiPath = "/repos/example/project";
const repository = { description: null, default_branch: "main", private: false, visibility: "public" };
const source = "export const value = 1;\n";
const sha = createHash("sha1").update(`blob ${Buffer.byteLength(source)}\0`).update(source).digest("hex");
const tree = { sha: "tree", truncated: false, tree: [{ path: "index.ts", type: "blob", sha, size: Buffer.byteLength(source) }] };

test("a revoked OAuth token falls back to anonymous GitHub reads and a verified public blob", async (t) => {
  const credentials = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === "raw.githubusercontent.com") {
      assert.equal(init.headers, undefined);
      return new Response(source);
    }
    credentials.push(init.headers.Authorization ?? null);
    if (init.headers.Authorization) return Response.json({}, { status: 401 });
    if (pathname === apiPath) return Response.json(repository);
    if (pathname === `${apiPath}/languages`) return Response.json({ TypeScript: 100 });
    if (pathname === `${apiPath}/git/trees/main`) return Response.json(tree);
    assert.fail(`Unexpected request to ${url}`);
  });

  const scan = await runGitHubScanWithToken(repoUrl, {}, "expired");
  assert.equal(scan.profile.metrics.scannedFiles, 1);
  assert.deepEqual(credentials, ["Bearer expired", null, null, null]);
});

test("GitHub rate-limiting responses are reported as rate limits with or without Retry-After", async (t) => {
  const configuredToken = process.env.GITHUB_TOKEN;
  delete process.env.GITHUB_TOKEN;
  t.after(() => {
    if (configuredToken !== undefined) process.env.GITHUB_TOKEN = configuredToken;
  });
  for (const headers of [{ "retry-after": "60" }, {}]) {
    const fetchMock = t.mock.method(globalThis, "fetch", async () =>
      Response.json({ message: "You have exceeded a secondary rate limit." }, { status: 403, headers }),
    );
    await assert.rejects(runGitHubScanWithToken(repoUrl), /GitHub rate limit reached/);
    fetchMock.mock.restore();
  }
});

test("a shared fallback credential cannot scan a repository it sees as private", async (t) => {
  const configuredToken = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "shared";
  t.after(() => {
    if (configuredToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = configuredToken;
  });
  const request = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(new URL(url).pathname, apiPath);
    return init.headers.Authorization
      ? Response.json({ ...repository, private: true, visibility: "private" })
      : Response.json({}, { status: 403, headers: { "x-ratelimit-remaining": "0" } });
  });

  await assert.rejects(runGitHubScanWithToken(repoUrl), /rate limit reached/);
  assert.equal(request.mock.callCount(), 2);
});
