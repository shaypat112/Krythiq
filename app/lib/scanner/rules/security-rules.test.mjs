import assert from "node:assert/strict";
import test from "node:test";
import ruleData from "./security-rules.json" with { type: "json" };
import policyData from "./scanner-policy.json" with { type: "json" };
import { ruleValidators, isTrackedSecretEnvFile, redactFindingSnippet } from "./validators.ts";
import { applySecurityRules } from "../apply-rules.ts";
import { scanLevelConfig } from "../scan-levels.ts";

const rules = new Map(ruleData.rules.map((rule) => [rule.id, rule]));
const matches = (id, source) => {
  const rule = rules.get(id);
  assert.ok(rule, `Missing rule ${id}`);
  return [...source.matchAll(new RegExp(rule.pattern, rule.flags))];
};
const accepts = (id, source) => {
  const rule = rules.get(id);
  const validator = rule.validator ? ruleValidators[rule.validator] : null;
  return matches(id, source).filter((match) => !validator || validator(match, source.trim()));
};

test("ruleset definitions are unique and valid", () => {
  assert.equal(ruleData.schemaVersion, 1);
  assert.equal(new Set(ruleData.rules.map((rule) => rule.id)).size, ruleData.rules.length);
  for (const rule of ruleData.rules) {
    assert.ok(rule.flags.includes("g"), `${rule.id} must be global`);
    assert.ok(rule.score >= 0 && rule.score <= 100, `${rule.id} score must be bounded`);
    assert.doesNotThrow(() => new RegExp(rule.pattern, rule.flags), `${rule.id} regex must compile`);
    if (rule.validator) assert.ok(ruleValidators[rule.validator], `${rule.id} validator must exist`);
  }
});

test("scanner policy has bounded limits and normalized file selectors", () => {
  assert.equal(policyData.schemaVersion, 1);
  assert.ok(policyData.limits.maxFileBytes > 0);
  assert.ok(policyData.limits.maxFiles > 0);
  assert.ok(policyData.limits.maxScanBytes >= policyData.limits.maxFileBytes);
  assert.ok(policyData.extensions.every((extension) => extension.startsWith(".") && extension === extension.toLowerCase()));
  assert.equal(new Set(policyData.defaultIgnoreDirectories).size, policyData.defaultIgnoreDirectories.length);
});

test("code injection rules match their intended constructs", () => {
  assert.equal(matches("EVAL", "const value = eval(input);").length, 1);
  assert.equal(matches("EVAL", "const value = retrieval(input);").length, 0);
  assert.equal(matches("EVAL", "window.eval(input);").length, 1);
  assert.equal(matches("CMD_INJECTION", "child_process.exec(command);").length, 1);
  assert.equal(matches("CMD_INJECTION", "execSync(command);").length, 1);
  assert.equal(matches("SHELL_INJECTION", "subprocess.run(command, shell=True)").length, 1);
  assert.equal(matches("NEW_FUNCTION", "const run = new Function(source);").length, 1);
  assert.equal(matches("SQL_PYTHON_FSTRING", "cursor.execute(f\"select * from users where id = {user_id}\")").length, 1);
});

test("credential rule captures the credential value for contextual validation", () => {
  const [match] = matches("HARDCODED_SECRET", "api_key = 'real-secret-value'");
  assert.equal(match?.[1], "real-secret-value");
  assert.equal(accepts("HARDCODED_SECRET", "api_key = 'real-secret-value'").length, 1);
  assert.equal(accepts("HARDCODED_SECRET", "api_key = 'placeholder'").length, 0);
  assert.equal(accepts("HARDCODED_SECRET", "// api_key = 'real-secret-value'").length, 0);
});

test("browser and transport rules match unsafe settings", () => {
  assert.equal(matches("DOM_XSS_RISK", "element.innerHTML = userInput").length, 1);
  assert.equal(matches("TLS_VALIDATION_DISABLED", "rejectUnauthorized: false").length, 1);
  assert.equal(matches("TLS_VALIDATION_DISABLED_PYTHON", "verify = False").length, 1);
  assert.equal(matches("NODE_TLS_DISABLED", "NODE_TLS_REJECT_UNAUTHORIZED=0").length, 1);
});

test("high-signal secret and supply-chain rules match realistic leaks", () => {
  assert.equal(matches("PRIVATE_KEY", "-----BEGIN OPENSSH PRIVATE KEY-----").length, 1);
  assert.equal(matches("GITHUB_TOKEN_EXPOSED", "ghp_abcdefghijklmnopqrstuvwxyz1234").length, 1);
  assert.equal(matches("AWS_ACCESS_KEY", "AKIAIOSFODNN7EXAMPLE").length, 1);
  assert.equal(matches("STRIPE_SECRET_KEY", "sk_live_51H7exampleSecretKey").length, 1);
  assert.equal(matches("JWT_NONE_ALG", "algorithms: ['none']").length, 1);
  assert.equal(matches("PULL_REQUEST_TARGET", "  pull_request_target:").length, 1);
  assert.equal(accepts("ACTIONS_EVENT_INJECTION", "          ISSUE_NUMBER: ${{ github.event.issue.number }}").length, 0);
  assert.equal(accepts("ACTIONS_EVENT_INJECTION", "          run: echo \"${{ github.event.issue.title }}\"").length, 1);
  assert.equal(accepts("ACTIONS_EVENT_INJECTION", "          run: ${{ github.event.issue.title }}").length, 1);
  assert.equal(accepts("ACTIONS_EVENT_INJECTION", "          script: ${{ github.event.comment.body }}").length, 1);
  assert.equal(matches("PATH_TRAVERSAL", "readFile(req.query.path)").length, 1);
  assert.equal(accepts("INSECURE_RANDOMNESS", "const color = Math.random();").length, 0);
  assert.equal(accepts("INSECURE_RANDOMNESS", "const sessionToken = Math.random();").length, 1);
});

test("placeholder env examples are not treated as tracked secrets", () => {
  assert.equal(isTrackedSecretEnvFile(".env"), true);
  assert.equal(isTrackedSecretEnvFile(".env.production"), true);
  assert.equal(isTrackedSecretEnvFile(".env.example"), false);
  assert.equal(redactFindingSnippet("secrets", "api_key = 'live'"), "[redacted]");
});

test("scan tiers include the expanded secret checks and apply rules consistently", () => {
  assert.ok(scanLevelConfig.low.ruleIds.includes("PRIVATE_KEY"));
  assert.ok(scanLevelConfig.mid.ruleIds.includes("JWT_NONE_ALG"));
  const findings = applySecurityRules([
    { path: "src/auth.ts", content: "const key = '-----BEGIN RSA PRIVATE KEY-----';\neval(userInput);\n" },
    { path: ".env.example", content: "API_KEY=placeholder\n" },
    { path: ".env", content: "API_KEY=live-secret\n" },
  ], { scanTier: "high" });
  assert.ok(findings.some((finding) => finding.type === "PRIVATE_KEY" && finding.snippet === "[redacted]"));
  assert.ok(findings.some((finding) => finding.type === "EVAL"));
  assert.ok(findings.some((finding) => finding.file === ".env" && finding.type === "TRACKED_ENV_FILE"));
  assert.equal(findings.some((finding) => finding.file === ".env.example"), false);
});
