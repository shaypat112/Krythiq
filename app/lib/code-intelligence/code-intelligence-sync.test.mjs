import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const files = [
  "analyze.ts",
  "entry-points.ts",
  "extract.ts",
  "graph.ts",
  "impact.ts",
  "paths.ts",
  "resolution.ts",
  "report.ts",
  "symbols.ts",
  "duplicates.ts",
  "clones.ts",
  "architecture.ts",
  "complexity.ts",
  "frontend.ts",
  "types.ts",
];

test("CLI code intelligence stays aligned with the web analyzers", async () => {
  for (const file of files) {
    const web = await readFile(new URL(`./${file}`, import.meta.url), "utf8");
    const cli = await readFile(new URL(`../../../backend/src/code-intelligence/${file}`, import.meta.url), "utf8");
    const normalizedCli = cli.replace(/from "(\.\/[^"]+)\.js"/g, 'from "$1.ts"');
    assert.equal(normalizedCli, web, `${file} drifted between web and CLI`);
  }
});
