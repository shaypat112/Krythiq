import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { compileFunction } from "node:vm";
import { build } from "esbuild";
import { normalizeGitHubRepository } from "./github-repository.ts";

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL("./server/github-repositories.ts", import.meta.url))],
  bundle: true,
  platform: "node",
  format: "cjs",
  write: false,
});
const repositoryModule = { exports: {} };
compileFunction(outputFiles[0].text, ["require", "module"])(createRequire(import.meta.url), repositoryModule);
const { listGitHubRepositories } = repositoryModule.exports;

test("normalizes manual GitHub slugs and URLs and rejects non-repository input", () => {
  for (const input of [" Acme/Repo ", "https://github.com/Acme/Repo.git/", "github.com/Acme/Repo"]) {
    assert.equal(normalizeGitHubRepository(input), "https://github.com/Acme/Repo");
  }
  for (const input of ["https://example.com/Acme/Repo", "Acme/..", "https://github.com/Acme/Repo/tree/main", ""]) {
    assert.equal(normalizeGitHubRepository(input), null);
  }
});

test("lists public, private and internal repositories across authenticated GitHub pages", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async (url, options) => {
    const endpoint = new URL(url);
    assert.equal(endpoint.origin, "https://api.github.com");
    assert.equal(endpoint.pathname, "/user/repos");
    assert.equal(endpoint.searchParams.get("affiliation"), "owner,collaborator,organization_member");
    assert.equal(options.headers.Authorization, "Bearer fixture");
    if (endpoint.searchParams.get("page") === "1") {
      return Response.json([{ full_name: "org/private", private: true, default_branch: "develop" }], {
        headers: { link: '<https://example.invalid/repos?page=2>; rel="next"' },
      });
    }
    assert.equal(endpoint.searchParams.get("page"), "2");
    return Response.json([
      { full_name: "org/internal", private: true, visibility: "internal" },
      { full_name: "user/public", private: false, default_branch: "main" },
    ]);
  });

  assert.deepEqual(await listGitHubRepositories("fixture"), [
    { fullName: "org/private", visibility: "private", defaultBranch: "develop" },
    { fullName: "org/internal", visibility: "internal", defaultBranch: null },
    { fullName: "user/public", visibility: "public", defaultBranch: "main" },
  ]);
  assert.equal(request.mock.callCount(), 2);
});

test("propagates a paginated rate-limit failure instead of returning a partial repository list", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) =>
    new URL(url).searchParams.get("page") === "1"
      ? Response.json([], { headers: { link: '<https://api.github.com/user/repos?page=2>; rel="next"' } })
      : Response.json({}, { status: 403, headers: { "x-ratelimit-remaining": "0" } }),
  );
  await assert.rejects(listGitHubRepositories("fixture"), { status: 403, rateLimited: true });
});
