import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import test from "node:test";

const cli = path.resolve("dist/index.js");

function run(args, cwd, env = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1", KRYTHIQ_CONFIG_DIR: env.KRYTHIQ_CONFIG_DIR ?? cwd, ...env },
  });
}

function runAsync(args, cwd, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd,
      env: { ...process.env, NO_COLOR: "1", KRYTHIQ_CONFIG_DIR: env.KRYTHIQ_CONFIG_DIR ?? cwd, ...env },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

async function withOllama(handler) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString("utf8");
    requests.push({ url: req.url, body });
    const reply = handler(req, body);
    res.writeHead(reply.status ?? 200, { "Content-Type": "application/json" });
    res.end(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body ?? {}));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const host = `http://127.0.0.1:${address.port}`;
  return {
    host,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("ai providers lists local and hosted options", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-ai-"));
  const result = run(["ai", "providers", "--json"], root);
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.deepEqual(body.providers.map((provider) => provider.id), ["none", "ollama", "mistral", "groq", "anthropic", "hosted"]);
});

test("ollama model discovery, review, and secret redaction stay local", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-ai-"));
  const file = path.join(root, "app.js");
  await writeFile(file, "const api_key = 'super-secret-value';\n");
  const ollama = await withOllama((req) => {
    if (req.url === "/api/tags") return { body: { models: [{ name: "llama3.2:latest" }] } };
    if (req.url === "/api/chat") return { body: { model: "llama3.2:latest", message: { content: "No issue confirmed." }, done: true } };
    return { status: 404, body: { error: "missing" } };
  });
  try {
    const models = await runAsync(["ai", "models", "--provider", "ollama", "--json"], root, { OLLAMA_HOST: ollama.host });
    assert.equal(models.status, 0, models.stderr);
    assert.deepEqual(JSON.parse(models.stdout).models, ["llama3.2:latest"]);

    const review = await runAsync(["review", file, "--provider", "ollama", "--model", "llama3.2", "--json"], root, { OLLAMA_HOST: ollama.host });
    assert.equal(review.status, 0, review.stderr);
    const payload = JSON.parse(review.stdout);
    assert.equal(payload.aiGenerated, true);
    assert.match(payload.analysis, /AI-generated/);
    assert.equal(ollama.requests.some((request) => request.url === "/api/chat"), true);
    assert.doesNotMatch(ollama.requests.find((request) => request.url === "/api/chat").body, /super-secret-value/);
    assert.doesNotMatch(review.stdout + review.stderr, /Tokens/);
  } finally {
    await ollama.close();
  }
});

test("missing ollama does not fall back to a cloud provider", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-ai-"));
  const file = path.join(root, "app.js");
  await writeFile(file, "export const value = 1;\n");
  const review = run(["review", file, "--provider", "ollama", "--model", "llama3.2"], root, {
    OLLAMA_HOST: "http://127.0.0.1:9",
    MISTRAL_API_KEY: "should-not-be-used",
    ANTHROPIC_API_KEY: "should-not-be-used",
  });
  assert.equal(review.status, 1);
  assert.match(review.stderr, /unreachable|Ollama/i);
  assert.doesNotMatch(review.stderr, /should-not-be-used/);
});

test("malformed ollama responses and remote hosts are rejected", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-ai-"));
  const file = path.join(root, "app.js");
  await writeFile(file, "export const value = 1;\n");
  const ollama = await withOllama((req) => {
    if (req.url === "/api/tags") return { body: { models: [{ name: "llama3.2:latest" }] } };
    return { body: "not-json" };
  });
  try {
    const review = await runAsync(["review", file, "--provider", "ollama", "--model", "llama3.2"], root, { OLLAMA_HOST: ollama.host });
    assert.equal(review.status, 1);
    assert.match(review.stderr, /not JSON|malformed|JSON/i);
  } finally {
    await ollama.close();
  }
  const remote = run(["ai", "configure", "--provider", "ollama", "--host", "http://example.com:11434"], root);
  assert.equal(remote.status, 1);
  assert.match(remote.stderr, /local endpoint/);
});

test("scan keeps deterministic findings when ollama fails", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-ai-"));
  await writeFile(path.join(root, "sample.js"), "eval(userInput);\n");
  const result = run(["scan", ".", "--offline", "--ai", "--provider", "ollama", "--model", "llama3.2", "--format", "json", "--no-semgrep", "--no-audit"], root, {
    OLLAMA_HOST: "http://127.0.0.1:9",
  });
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(body.findings.some((finding) => finding.type === "EVAL"), true);
  assert.equal(body.aiSummary, null);
  assert.match(result.stderr, /AI summary unavailable/);
});

test("run preserves the child exit code when ollama analysis fails", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-ai-"));
  const result = run(["run", "node -e \"console.error('Error: boom\\\\n    at foo (app.js:1:1)'); process.exit(7)\"", "--provider", "ollama", "--model", "llama3.2"], root, {
    OLLAMA_HOST: "http://127.0.0.1:9",
  });
  assert.equal(result.status, 7, result.stderr + result.stdout);
});
