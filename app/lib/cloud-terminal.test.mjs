import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  cloudExecCurl,
  cloudExportCommand,
  cloudStatusCurl,
  isCloudToken,
  normalizeCloudLabel,
  normalizePairingCode,
  parseCloudCommand,
} from "./cloud-terminal.ts";

const token = `kry_cloud_${"a".repeat(43)}`;

test("cloud tokens, labels, pairing codes, and commands stay strictly validated", () => {
  assert.equal(isCloudToken(token), true);
  assert.equal(isCloudToken("kry_cli_" + "a".repeat(43)), false);
  assert.equal(normalizeCloudLabel("  My   phone  "), "My phone");
  assert.equal(normalizeCloudLabel(""), null);
  assert.equal(normalizePairingCode("ab12-cd34"), null);
  assert.equal(normalizePairingCode("ab2c-de3f"), "AB2C-DE3F");
  assert.deepEqual(parseCloudCommand("status"), { command: "status", repository: null });
  assert.deepEqual(parseCloudCommand("scan acme/widget"), { command: "scan", repository: "acme/widget" });
  assert.equal(parseCloudCommand("rm -rf /"), null);
  assert.equal(parseCloudCommand("status extra"), null);
  assert.equal(parseCloudCommand("scan"), null);
  assert.deepEqual(parseCloudCommand("SCAN acme/widget"), { command: "scan", repository: "acme/widget" });
  assert.equal(normalizePairingCode("ab2c de3f"), "AB2C-DE3F");
  assert.equal(normalizePairingCode("IIII-0000"), null);
  assert.match(cloudExportCommand(token), /KRYTHIQ_TOKEN/);
  assert.match(cloudStatusCurl("https://www.krythiq.dev"), /\/api\/cloud\/connect/);
  assert.match(cloudExecCurl("https://www.krythiq.dev", "tokens"), /\/api\/terminal\/exec/);
});

test("cloud token APIs hash secrets, accept bearer auth, and never echo stored hashes", async () => {
  const store = await readFile(new URL("./server/cloudTerminalStore.ts", import.meta.url), "utf8");
  const tokensRoute = await readFile(new URL("../api/cloud/tokens/route.ts", import.meta.url), "utf8");
  const connectRoute = await readFile(new URL("../api/cloud/connect/route.ts", import.meta.url), "utf8");
  const execRoute = await readFile(new URL("../api/terminal/exec/route.ts", import.meta.url), "utf8");
  const auth = await readFile(new URL("./server/cloudTerminalAuth.ts", import.meta.url), "utf8");
  const settingsSave = await readFile(new URL("../api/settings/save/route.ts", import.meta.url), "utf8");
  const readme = await readFile(new URL("../../README.md", import.meta.url), "utf8");
  assert.match(store, /createHash\("sha256"\)/);
  assert.match(store, /token_hash/);
  assert.match(store, /stripCloudSecretsFromSettings/);
  assert.match(store, /cloud\.terminal\.storage_fallback/);
  assert.match(store, /updated_at=eq/);
  assert.doesNotMatch(tokensRoute, /token_hash/);
  assert.match(tokensRoute, /requireVerifiedRequestAuth/);
  assert.match(tokensRoute, /storageMode/);
  assert.match(connectRoute, /requireCloudOrSessionAuth/);
  assert.match(execRoute, /parseCloudCommand/);
  assert.match(auth, /isCloudToken/);
  assert.match(auth, /requireVerifiedRequestAuth/);
  assert.match(settingsSave, /preserveCloudSecretsFromCurrent/);
  assert.match(settingsSave, /accessToken/);
  assert.match(settingsSave, /status: 503/);
  assert.doesNotMatch(settingsSave, /\.catch\(\(\) => normalized\)/);
  assert.match(store, /AbortSignal\.timeout/);
  assert.match(readme, /cloud_terminal_tokens/);
  assert.match(readme, /cloud_terminal_pairings/);
  assert.match(readme, /cloud\.terminal\.storage_fallback/);
  assert.match(readme, /Cutover warning/);
});
