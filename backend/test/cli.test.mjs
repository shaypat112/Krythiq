import assert from "node:assert/strict";
import { mkdtemp, mkdir, symlink, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const cli = path.resolve("dist/index.js");

function run(args, cwd = process.cwd()) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
  });
}

test("help starts without requiring a writable credential store", () => {
  const result = run(["--help"]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Commands:/);
  assert.match(result.stdout, /connect/);
  assert.match(result.stdout, /whoami/);
  assert.match(result.stdout, /token/);
});

test("whoami is registered as a standalone command", () => {
  const result = run(["whoami", "--help"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /show which Krythiq\.dev account/);
});

test("CLI starts through a package-manager-style binary symlink", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-bin-"));
  let binary;
  if (process.platform === "win32") {
    binary = path.join(root, "krythiq.cmd");
    await writeFile(binary, `@echo off\r\n"${process.execPath}" "${cli}" %*\r\n`);
  } else {
    binary = path.join(root, "krythiq");
    await symlink(cli, binary);
  }
  const result = process.platform === "win32"
    ? spawnSync(`"${binary}" --version`, { encoding: "utf8", shell: true })
    : spawnSync(binary, ["--version"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), JSON.parse(await readFile("package.json", "utf8")).version);
});

test("scan save and token commands are registered", () => {
  const scanHelp = run(["scan", "--help"]);
  assert.equal(scanHelp.status, 0, scanHelp.stderr);
  assert.match(scanHelp.stdout, /--save/);
  assert.match(scanHelp.stdout, /--no-builtin-rules/);
  assert.match(scanHelp.stdout, /built-in Krythiq rule pack/);
  const tokenHelp = run(["token", "--help"]);
  assert.equal(tokenHelp.status, 0, tokenHelp.stderr);
  assert.match(tokenHelp.stdout, /show the Token balance/);
});

test("impact reports local import paths and rejects paths outside the project", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-impact-"));
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "src", "entry.ts"), "import './feature';\n");
  await writeFile(path.join(root, "src", "feature.ts"), "import './session';\n");
  await writeFile(path.join(root, "src", "session.ts"), "export const session = 1;\n");
  const result = run(["impact", ".", "--file", "src/session.ts", "--format", "json"], root);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.target, "src/session.ts");
  assert.deepEqual(report.provenance, { analyzer: "krythiq-module-graph", source: "local-working-tree", revision: null });
  assert.equal(typeof report.inventory.skippedByPolicy, "number");
  assert.equal(typeof report.inventory.unsupported, "number");
  assert.deepEqual(report.paths.map((item) => item.file), ["src/feature.ts", "src/entry.ts"]);
  assert.equal(report.paths[1].edges[0].line, 1);
  assert.match(report.caveats[0], /not confirmed runtime/);
  const outside = run(["impact", ".", "--file", "../outside.ts", "--format", "json"], root);
  assert.equal(outside.status, 2);
  assert.equal(outside.stdout, "");
});

test("impact discloses omitted non-default TypeScript configuration", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-impact-config-"));
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "tsconfig.app.json"), JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }));
  await writeFile(path.join(root, "src", "entry.ts"), "import '@/session';\n");
  await writeFile(path.join(root, "src", "session.ts"), "export const session = 1;\n");
  const result = run(["impact", ".", "--file", "src/session.ts", "--format", "json"], root);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.paths.length, 0);
  assert.ok(report.inventory.unsupported > 0);
  assert.ok(report.caveats.some((item) => item.includes("config inheritance")));
});

test("offline scans report coverage and keep JSON machine-readable", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-offline-"));
  await writeFile(path.join(root, "sample.js"), "eval(userInput);\n");
  const result = run(["scan", ".", "--offline", "--depth", "quick", "--format", "json", "--no-semgrep", "--no-audit"], root);
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(body.findings.some((finding) => finding.type === "EVAL"), true);
  assert.equal(body.coverage.depth, "quick");
  assert.equal(typeof body.coverage.counts.read, "number");
  assert.equal(body.coverage.analyzersRun.includes("module-graph"), false);
  assert.equal(body.coverage.analyzersRun.includes("custom-rules"), false);
  assert.equal(body.coverage.analyzersRun.includes("semgrep"), false);
  assert.equal(body.coverage.analyzersRun.includes("npm-audit"), false);
  assert.equal(body.aiSummary, null);
});

test("deep scans report clone, cycle, and complexity findings", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-intel-"));
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "fixture", main: "./index.js" }));
  await writeFile(path.join(root, "index.js"), "import './a.js';\nimport './one.js';\nimport './two.js';\n");
  await writeFile(path.join(root, "a.js"), "import { b } from './b.js';\nexport function a() { return b(); }\n");
  await writeFile(path.join(root, "b.js"), "import { a } from './a.js';\nexport function b() { return a(); }\n");
  const clone = "export function shared(input) {\n  const trimmed = input.trim();\n  const upper = trimmed.toUpperCase();\n  return upper;\n}\n";
  await writeFile(path.join(root, "one.js"), clone);
  await writeFile(path.join(root, "two.js"), clone.replace("shared", "copied"));
  const quick = run(["scan", ".", "--offline", "--depth", "quick", "--format", "json", "--no-semgrep", "--no-audit"], root);
  assert.equal(quick.status, 0, quick.stderr);
  assert.equal(JSON.parse(quick.stdout).coverage.analyzersRun.includes("module-graph"), false);
  const deep = run(["scan", ".", "--offline", "--depth", "deep", "--format", "json", "--no-semgrep", "--no-audit"], root);
  assert.equal(deep.status, 0, deep.stderr);
  const body = JSON.parse(deep.stdout);
  assert.equal(body.coverage.analyzersRun.includes("module-graph"), true);
  assert.equal(body.coverage.analyzersRun.includes("clone-families"), true);
  assert.equal(body.coverage.analyzersRun.includes("complexity"), true);
  assert.equal(body.findings.some((finding) => finding.type === "CIRCULAR_DEPENDENCY" && finding.source === "code-graph"), true);
  assert.equal(body.findings.some((finding) => finding.type === "EXACT_DUPLICATE_CLONE" || finding.type === "DUPLICATE_IMPLEMENTATION_CANDIDATE"), true);
});

test("scan emits valid JSON and custom-rule findings", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-test-"));
  await mkdir(path.join(root, ".krythiq"));
  await writeFile(path.join(root, "sample.js"), "dangerousFunction();\n");
  await writeFile(path.join(root, ".krythiq", "rules.json"), JSON.stringify({
    patterns: [{ pattern: "dangerousFunction\\(", severity: "high", type: "CUSTOM_CALL", message: "Unsafe call" }],
  }));

  const result = run(["scan", ".", "--format", "json"], root);
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(body.findings.length, 1);
  assert.equal(body.findings[0].type, "CUSTOM_CALL");

  const ciFailure = run(["scan", ".", "--ci", "--fail-on", "high", "--format", "json"], root);
  assert.equal(ciFailure.status, 1);

  const higherThreshold = run(["scan", ".", "--ci", "--fail-on", "critical", "--format", "json"], root);
  assert.equal(higherThreshold.status, 0);
});

test("scan rejects invalid modes and missing directories", () => {
  const invalidMode = run(["scan", "--format", "xml"]);
  assert.notEqual(invalidMode.status, 0);
  assert.match(invalidMode.stderr, /Allowed choices/);

  const missing = run(["scan", "does-not-exist"]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /not a directory/);
});

test("run preserves shell quoting and child exit codes", () => {
  const node = `"${process.execPath}"`;
  const success = run(["run", `${node} -e \"console.log('hello world')\"`, "--no-ai"]);
  assert.equal(success.status, 0, success.stderr);
  assert.match(success.stdout, /hello world/);

  const failure = run(["run", `${node} -e \"process.exit(7)\"`, "--no-ai"]);
  assert.equal(failure.status, 7);
});

test("run reports a signal-terminated command as a failure", { skip: process.platform === "win32" }, () => {
  const result = run(["run", "kill -TERM $$", "--no-ai"]);
  assert.equal(result.status, 143, result.stderr);
  assert.match(result.stdout, /SIGTERM/);
});

async function scanFixture() {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-artifact-"));
  await mkdir(path.join(root, ".krythiq"));
  await writeFile(path.join(root, "sample.js"), "dangerousFunction();\n");
  await writeFile(path.join(root, ".krythiq", "rules.json"), JSON.stringify({
    patterns: [{ pattern: "dangerousFunction\\(", severity: "high", type: "CUSTOM_CALL", message: "Unsafe | call" }],
  }));
  return root;
}

const localOnly = ["--no-semgrep", "--no-audit"];

test("scan writes reusable JSON reports, preserves existing files, and supports explicit replacement", async () => {
  const root = await scanFixture();
  const destination = path.join(root, "artifacts", "scan.json");
  const first = run(["scan", ".", ...localOnly, "--format", "json", "--output", destination], root);
  assert.equal(first.status, 0, first.stderr);
  const { readFile, stat } = await import("node:fs/promises");
  const original = await readFile(destination, "utf8");
  assert.deepEqual(JSON.parse(original), JSON.parse(first.stdout));
  assert.equal(JSON.parse(original).findings[0].type, "CUSTOM_CALL");
  if (process.platform !== "win32") assert.equal((await stat(destination)).mode & 0o077, 0);
  const duplicate = run(["scan", ".", ...localOnly, "--format", "json", "--output", destination], root);
  assert.equal(duplicate.status, 2);
  assert.match(duplicate.stderr, /--overwrite/);
  assert.equal(await readFile(destination, "utf8"), original);
  const replacement = run(["scan", ".", ...localOnly, "--format", "markdown", "--output", destination, "--overwrite"], root);
  assert.equal(replacement.status, 0, replacement.stderr);
  assert.match(await readFile(destination, "utf8"), /^# Krythiq Scan Report/);
});

test("CI writes artifacts before returning a failing severity status", async () => {
  const root = await scanFixture();
  const destination = path.join(root, "scan.json");
  const result = run(["scan", ".", ...localOnly, "--format", "json", "--output", destination, "--ci"], root);
  assert.equal(result.status, 1, result.stderr);
  const { readFile } = await import("node:fs/promises");
  assert.equal(JSON.parse(await readFile(destination, "utf8")).findings.length, 1);
});

test("report converts saved evidence to SARIF and escapes Markdown table cells", async () => {
  const root = await scanFixture();
  run(["scan", ".", ...localOnly, "--format", "json", "--output", "scan.json"], root);
  // Remove source input: the report command must operate on the artifact alone.
  const { unlink } = await import("node:fs/promises");
  await unlink(path.join(root, "sample.js"));
  const sarif = run(["report", "scan.json", "--format", "sarif"], root);
  assert.equal(sarif.status, 0, sarif.stderr);
  const body = JSON.parse(sarif.stdout);
  assert.equal(body.version, "2.1.0");
  assert.equal(body.runs[0].results[0].level, "error");
  const markdown = run(["report", "scan.json", "--format", "markdown"], root);
  assert.equal(markdown.status, 0, markdown.stderr);
  assert.match(markdown.stdout, /Unsafe \\\| call/);
});

test("report display filters cannot hide evidence from CI", async () => {
  const root = await scanFixture();
  run(["scan", ".", ...localOnly, "--format", "json", "--output", "scan.json"], root);
  const result = run(["report", "scan.json", "--min-severity", "critical", "--ci", "--fail-on", "high", "--format", "json"], root);
  assert.equal(result.status, 1, result.stderr);
  assert.equal(JSON.parse(result.stdout).findings.length, 0);
});

test("report rejects malformed evidence and unreadable destinations", async () => {
  const root = await scanFixture();
  await writeFile(path.join(root, "bad.json"), JSON.stringify({ findings: [{ severity: "__proto__" }] }));
  const invalid = run(["report", "bad.json", "--format", "json"], root);
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /Invalid finding/);
  const directory = run(["report", "."], root);
  assert.equal(directory.status, 2);
  const missing = run(["report", "missing.json"], root);
  assert.equal(missing.status, 2);
});

test("doctor emits local diagnostics without exposing environment credentials", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-doctor-"));
  const result = spawnSync(process.execPath, [cli, "doctor", root, "--format", "json"], {
    encoding: "utf8",
    env: { ...process.env, PATH: "", NO_COLOR: "1", ANTHROPIC_API_KEY: "private-anthropic-sentinel", MISTRAL_API_KEY: "private-mistral-sentinel" },
  });
  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(body.ok, true);
  assert.ok(body.checks.some(check => check.name === "Semgrep" && check.status === "warn"));
  assert.doesNotMatch(result.stdout + result.stderr, /private-anthropic-sentinel|private-mistral-sentinel/);
  const strict = spawnSync(process.execPath, [cli, "doctor", root, "--strict", "--format", "json"], { encoding: "utf8", env: { ...process.env, PATH: "", NO_COLOR: "1" } });
  assert.equal(strict.status, 1);
  assert.equal(JSON.parse(strict.stdout).ok, false);
  const missing = run(["doctor", path.join(root, "missing"), "--format", "json"]);
  assert.equal(missing.status, 1);
  assert.ok(JSON.parse(missing.stdout).checks.some(check => check.status === "fail"));
});

test("dashboard save failures stay on stderr without corrupting JSON evidence", async () => {
  const root = await scanFixture();
  const result = spawnSync(process.execPath, [cli, "scan", ".", ...localOnly, "--format", "json", "--save"], {
    cwd: root, encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1", KRYTHIQ_CLI_TOKEN: "local-test-token", KRYTHIQ_DASHBOARD_URL: "http://127.0.0.1:1" },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).findings.length, 1);
  assert.match(result.stderr, /Scan was not saved/);
});

test("local rules do not follow symlinked files outside the scan directory", { skip: process.platform === "win32" }, async () => {
  const root = await scanFixture();
  const outside = await mkdtemp(path.join(tmpdir(), "krythiq-outside-"));
  await writeFile(path.join(outside, "private.js"), "dangerousFunction();");
  await symlink(path.join(outside, "private.js"), path.join(root, "linked.js"));
  const result = run(["scan", ".", ...localOnly, "--format", "json"], root);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).findings.map(f => f.file), ["sample.js"]);
});

test("Semgrep receives configured exclusions and normalizes its severity", { skip: process.platform === "win32" }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-semgrep-"));
  const bin = await mkdtemp(path.join(tmpdir(), "krythiq-engine-"));
  await writeFile(path.join(root, "krythiq.config.json"), JSON.stringify({ scan: { ignore: ["postgres/**"] } }));
  const executable = path.join(bin, "semgrep");
  await writeFile(executable, "#!/usr/bin/env node\n" +
    "if (!process.argv.includes('--exclude=postgres/**')) process.exit(9);\n" +
    "console.log(JSON.stringify({results:[{check_id:'rule',path:'sample.js',start:{line:1},extra:{severity:'ERROR',message:'Unsafe'}}]}));\n", { mode: 0o700 });
  const result = spawnSync(process.execPath, [cli, "scan", ".", "--no-audit", "--format", "json", "--ci"], {
    cwd: root, encoding: "utf8", env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH, NO_COLOR: "1", NO_UPDATE_NOTIFIER: "1" },
  });
  assert.equal(result.status, 1, result.stderr);
  const [finding] = JSON.parse(result.stdout).findings;
  assert.equal(finding.severity, "high");
  assert.equal(finding.file, "sample.js");
});

async function builtinFixture(contents = "const value = eval(userInput);\n") {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-builtin-"));
  await writeFile(path.join(root, "sample.js"), contents);
  return root;
}

test("built-in rules report findings when Semgrep and npm audit are disabled", async () => {
  const root = await builtinFixture();
  const result = run(["scan", ".", ...localOnly, "--format", "json"], root);
  assert.equal(result.status, 0, result.stderr);
  const findings = JSON.parse(result.stdout).findings;
  const evalFinding = findings.find((finding) => finding.type === "EVAL");
  assert.ok(evalFinding, "expected a built-in EVAL finding");
  assert.equal(evalFinding.source, "builtin-rules");
  assert.equal(evalFinding.severity, "high");
  assert.equal(evalFinding.file, "sample.js");
  assert.match(evalFinding.message, /eval\(\)/);
});

test("--no-builtin-rules skips the bundled pack", async () => {
  const root = await builtinFixture();
  const result = run(["scan", ".", ...localOnly, "--no-builtin-rules", "--format", "json"], root);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).findings, []);
});

test("built-in findings appear in text, JSON, and SARIF output and fail CI at the matching threshold", async () => {
  const root = await builtinFixture();
  const json = run(["scan", ".", ...localOnly, "--format", "json"], root);
  assert.equal(json.status, 0, json.stderr);
  const jsonFinding = JSON.parse(json.stdout).findings.find((finding) => finding.type === "EVAL");
  assert.equal(jsonFinding.source, "builtin-rules");

  const text = run(["scan", ".", ...localOnly, "--format", "text"], root);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /EVAL/);
  assert.match(text.stdout, /eval\(\) detected/);

  const sarif = run(["scan", ".", ...localOnly, "--format", "sarif"], root);
  assert.equal(sarif.status, 0, sarif.stderr);
  const sarifBody = JSON.parse(sarif.stdout);
  assert.equal(sarifBody.version, "2.1.0");
  assert.ok(sarifBody.runs[0].results.some((result) => result.ruleId === "EVAL"));

  const ciHigh = run(["scan", ".", ...localOnly, "--ci", "--fail-on", "high", "--format", "json"], root);
  assert.equal(ciHigh.status, 1, ciHigh.stderr);
  const ciCritical = run(["scan", ".", ...localOnly, "--ci", "--fail-on", "critical", "--format", "json"], root);
  assert.equal(ciCritical.status, 0, ciCritical.stderr);
});

test("saved built-in findings convert through the report command", async () => {
  const root = await builtinFixture();
  const scan = run(["scan", ".", ...localOnly, "--format", "json", "--output", "scan.json"], root);
  assert.equal(scan.status, 0, scan.stderr);
  const report = run(["report", "scan.json", "--format", "sarif"], root);
  assert.equal(report.status, 0, report.stderr);
  assert.ok(JSON.parse(report.stdout).runs[0].results.some((result) => result.ruleId === "EVAL"));
});

test("built-in rules skip comments and placeholder secrets", async () => {
  const commented = await builtinFixture("// eval(userInput);\n");
  const commentedScan = run(["scan", ".", ...localOnly, "--format", "json"], commented);
  assert.equal(commentedScan.status, 0, commentedScan.stderr);
  assert.equal(JSON.parse(commentedScan.stdout).findings.some((finding) => finding.type === "EVAL"), false);

  const placeholder = await builtinFixture("const api_key = 'placeholder';\n");
  const placeholderScan = run(["scan", ".", ...localOnly, "--format", "json"], placeholder);
  assert.equal(placeholderScan.status, 0, placeholderScan.stderr);
  assert.equal(JSON.parse(placeholderScan.stdout).findings.some((finding) => finding.type === "HARDCODED_SECRET"), false);

  const secret = await builtinFixture("const api_key = 'real-secret-value';\n");
  const secretScan = run(["scan", ".", ...localOnly, "--format", "json"], secret);
  assert.equal(secretScan.status, 0, secretScan.stderr);
  const secretFinding = JSON.parse(secretScan.stdout).findings.find((finding) => finding.type === "HARDCODED_SECRET");
  assert.ok(secretFinding);
  assert.equal(secretFinding.source, "builtin-rules");
  assert.equal(secretFinding.snippet, "[redacted]");
});

test("custom rules still run alongside the built-in pack", async () => {
  const root = await scanFixture();
  await writeFile(path.join(root, "eval.js"), "eval(userInput);\n");
  const result = run(["scan", ".", ...localOnly, "--format", "json"], root);
  assert.equal(result.status, 0, result.stderr);
  const findings = JSON.parse(result.stdout).findings;
  assert.ok(findings.some((finding) => finding.type === "CUSTOM_CALL" && finding.source === "rules"));
  assert.ok(findings.some((finding) => finding.type === "EVAL" && finding.source === "builtin-rules"));
});

test("EVAL ignores identifiers that only end in eval", async () => {
  const root = await builtinFixture("const value = retrieval(userInput);\n");
  const result = run(["scan", ".", ...localOnly, "--format", "json"], root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).findings.some((finding) => finding.type === "EVAL"), false);
});

test("built-in workflow rules scan GitHub Actions YAML files", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-workflow-"));
  await mkdir(path.join(root, ".github", "workflows"), { recursive: true });
  await writeFile(path.join(root, ".github", "workflows", "ci.yml"), "on:\n  pull_request_target:\n    types: [opened]\n");
  const result = run(["scan", ".", ...localOnly, "--format", "json"], root);
  assert.equal(result.status, 0, result.stderr);
  const finding = JSON.parse(result.stdout).findings.find((item) => item.type === "PULL_REQUEST_TARGET");
  assert.ok(finding, "expected a built-in workflow finding");
  assert.equal(finding.source, "builtin-rules");
});

test("secret matches redact every snippet on the same line", async () => {
  const root = await builtinFixture('localStorage.setItem("token", "ghp_abcdefghijklmnopqrstuvwxyz1234");\n');
  const result = run(["scan", ".", ...localOnly, "--format", "json"], root);
  assert.equal(result.status, 0, result.stderr);
  const findings = JSON.parse(result.stdout).findings;
  assert.ok(findings.some((finding) => finding.type === "GITHUB_TOKEN_EXPOSED"));
  assert.ok(findings.some((finding) => finding.type === "LOCALSTORAGE_TOKEN"));
  for (const finding of findings) {
    assert.equal(finding.snippet, "[redacted]");
    assert.doesNotMatch(JSON.stringify(finding), /ghp_abcdefghijklmnopqrstuvwxyz1234/);
  }
});

test("multiline secret matches redact findings on every spanned line", async () => {
  const root = await builtinFixture("password:\n  'real-secret-value'; localStorage.setItem(\"session\", user);\n");
  const result = run(["scan", ".", ...localOnly, "--format", "json"], root);
  assert.equal(result.status, 0, result.stderr);
  const findings = JSON.parse(result.stdout).findings;
  assert.ok(findings.some((finding) => finding.type === "HARDCODED_SECRET"));
  assert.ok(findings.some((finding) => finding.type === "LOCALSTORAGE_TOKEN"));
  for (const finding of findings) assert.equal(finding.snippet, "[redacted]");
});

test("workflow env bindings of GitHub event data are not treated as injection", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-workflow-env-"));
  await mkdir(path.join(root, ".github", "workflows"), { recursive: true });
  await writeFile(path.join(root, ".github", "workflows", "summary.yml"), "jobs:\n  summary:\n    steps:\n      - env:\n          ISSUE_NUMBER: ${{ github.event.issue.number }}\n        run: echo \"$ISSUE_NUMBER\"\n");
  const safe = run(["scan", ".", ...localOnly, "--format", "json"], root);
  assert.equal(safe.status, 0, safe.stderr);
  assert.equal(JSON.parse(safe.stdout).findings.some((finding) => finding.type === "ACTIONS_EVENT_INJECTION"), false);

  await writeFile(path.join(root, ".github", "workflows", "unsafe.yml"), "jobs:\n  unsafe:\n    steps:\n      - run: echo \"${{ github.event.issue.title }}\"\n      - run: ${{ github.event.issue.body }}\n");
  const unsafe = run(["scan", ".", ...localOnly, "--format", "json"], root);
  assert.equal(unsafe.status, 0, unsafe.stderr);
  assert.ok(JSON.parse(unsafe.stdout).findings.some((finding) => finding.type === "ACTIONS_EVENT_INJECTION" && finding.source === "builtin-rules"));
  assert.equal(JSON.parse(unsafe.stdout).findings.filter((finding) => finding.type === "ACTIONS_EVENT_INJECTION").length, 2);
});

test("CLI bundled rules stay in sync with the web scanner ruleset", async () => {
  const webRules = JSON.parse(await readFile(new URL("../../app/lib/scanner/rules/security-rules.json", import.meta.url), "utf8"));
  const cliRules = JSON.parse(await readFile(new URL("../src/rules/security-rules.json", import.meta.url), "utf8"));
  assert.equal(cliRules.rules.length, 43);
  assert.deepEqual(cliRules, webRules);
});
