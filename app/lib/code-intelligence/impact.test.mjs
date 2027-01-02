import assert from "node:assert/strict";
import test from "node:test";
import { analyzeFileReachability } from "./analyze.ts";
import { findImportImpact } from "./impact.ts";

const file = (path, content) => ({ path, content });
const sources = [
  file("app/page.ts", "import '../feature'; import '../other'"),
  file("feature.ts", "import './session'; import './other'"),
  file("other.ts", "import './session'; import './feature'"),
  file("session.ts", "export const session = 1"),
  file("unrelated.ts", "export const value = 1"),
];

test("finds deterministic shortest import paths with concrete edge evidence", () => {
  const first = findImportImpact(analyzeFileReachability(sources).graph, "session.ts");
  const second = findImportImpact(analyzeFileReachability([...sources].reverse()).graph, "session.ts");
  assert.deepEqual(first, second);
  assert.deepEqual(first.paths.map(({ file, distance }) => [file, distance]), [
    ["feature.ts", 1], ["other.ts", 1], ["app/page.ts", 2],
  ]);
  assert.deepEqual(first.paths[2].edges.map(({ from, to }) => [from, to]), [
    ["app/page.ts", "feature.ts"], ["feature.ts", "session.ts"],
  ]);
  assert.ok(first.paths.every((item) => item.edges.every((edge) => edge.line > 0 && edge.kind === "static-import")));
  assert.equal(first.truncated, false);
});

test("reports missing targets and truncation instead of implying complete results", () => {
  const graph = analyzeFileReachability(sources).graph;
  assert.equal(findImportImpact(graph, "missing.ts").found, false);
  const depthLimited = findImportImpact(graph, "session.ts", { maxDepth: 1 });
  assert.equal(depthLimited.truncated, true);
  assert.equal(depthLimited.paths.length, 2);
  const fileLimited = findImportImpact(graph, "session.ts", { maxFiles: 1 });
  assert.equal(fileLimited.truncated, true);
  assert.equal(fileLimited.paths.length, 1);
});
