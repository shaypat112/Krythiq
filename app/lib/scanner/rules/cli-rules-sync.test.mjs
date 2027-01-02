import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import webRules from "./security-rules.json" with { type: "json" };

const cliRulesPath = new URL("../../../../backend/src/rules/security-rules.json", import.meta.url);

test("CLI bundled rules stay in sync with the web scanner ruleset", async () => {
  const cliRules = JSON.parse(await readFile(cliRulesPath, "utf8"));
  assert.equal(webRules.rules.length, 43);
  assert.deepEqual(cliRules, webRules);
});
