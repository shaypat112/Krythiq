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
const githubReadBundle = await build({
  entryPoints: [fileURLToPath(new URL("./server/github-read.ts", import.meta.url))],
  bundle: true, platform: "node", format: "cjs", packages: "external", write: false,
});
const githubReadModule = { exports: {} };
compileFunction(githubReadBundle.outputFiles[0].text, ["require", "module"])(createRequire(import.meta.url), githubReadModule);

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
      assert.equal(pathname, "/example/project/commit-sha/index.ts");
      return new Response(source);
    }
    credentials.push(init.headers.Authorization ?? null);
    if (init.headers.Authorization) return Response.json({}, { status: 401 });
    if (pathname === apiPath) return Response.json(repository);
    if (pathname === `${apiPath}/languages`) return Response.json({ TypeScript: 100 });
    if (pathname === `${apiPath}/branches/main`) return Response.json({ commit: { sha: "commit-sha" } });
    if (pathname === `${apiPath}/git/trees/commit-sha`) return Response.json(tree);
    assert.fail(`Unexpected request to ${url}`);
  });

  const scan = await runGitHubScanWithToken(repoUrl, {}, "expired");
  assert.equal(scan.profile.metrics.scannedFiles, 1);
  assert.equal(scan.revision.headSha, "commit-sha");
  assert.deepEqual(credentials, ["Bearer expired", null, null, null, null]);
});

test("comparison and report use the pinned commit, not the tree identifier", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === "raw.githubusercontent.com") return new Response(source);
    if (pathname === apiPath) return Response.json(repository);
    if (pathname === `${apiPath}/languages`) return Response.json({ TypeScript: 100 });
    if (pathname === `${apiPath}/branches/main`) return Response.json({ commit: { sha: "commit-sha" } });
    if (pathname === `${apiPath}/git/trees/commit-sha`) return Response.json(tree);
    if (pathname === `${apiPath}/compare/base...commit-sha`) return Response.json({ base_commit: { sha: "base-commit" }, files: [] });
    if (pathname === `${apiPath}/git/trees/base-commit`) return Response.json(tree);
    if (pathname === `${apiPath}/git/blobs/${sha}`) return Response.json({ encoding: "base64", content: Buffer.from(source).toString("base64") });
    assert.fail(`Unexpected request to ${url}`);
  });
  const scan = await runGitHubScanWithToken(repoUrl, { baseRef: "base" });
  assert.equal(scan.revision.headSha, "commit-sha");
  assert.equal(scan.revision.baseSha, "base-commit");
});

test("compare requests do not permit path traversal", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  for (const endpoint of ["/repos/example/../compare/base...head", "/repos/example/project/compare/../other...head", "/repos/example/project/compare/base...head/../x"]) {
    await assert.rejects(githubReadModule.exports.readGitHubResponse(endpoint), { status: 400 });
  }
  assert.equal(fetchMock.mock.callCount(), 0);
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
