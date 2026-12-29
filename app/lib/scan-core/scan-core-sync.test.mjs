import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const files = ["types.ts", "depth.ts", "finding.ts", "coverage.ts", "inventory.ts", "pipeline.ts", "index.ts"];

test("CLI scan-core stays aligned with the shared web scanning core", async () => {
  for (const file of files) {
    const web = await readFile(new URL(`./${file}`, import.meta.url), "utf8");
    const cli = await readFile(new URL(`../../../backend/src/scan-core/${file}`, import.meta.url), "utf8");
    const normalizedCli = cli.replace(/from "(\.\/[^"]+)\.js"/g, 'from "$1.ts"');
    assert.equal(normalizedCli, web, `${file} drifted between web and CLI`);
  }
});
