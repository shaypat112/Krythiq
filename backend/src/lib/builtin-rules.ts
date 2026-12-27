import ruleData from "../rules/security-rules.json" with { type: "json" };
import type { Severity } from "./scan-report.js";

export type RuleValidator = (match: RegExpMatchArray, sourceLine: string) => boolean;

export interface BuiltinRule {
  id: string;
  pattern: RegExp;
  severity: Severity;
  score: number;
  category: "code" | "secrets";
  message: string;
  suggestion: string;
  validator?: RuleValidator;
}

type RuleDefinition = {
  id: string;
  pattern: string;
  flags: string;
  severity: Severity;
  score: number;
  category: "code" | "secrets";
  message: string;
  suggestion: string;
  validator?: string;
};

const placeholderSecret = /^(?:changeme|example|placeholder|your[_-]|test(?:ing)?|dummy|fake|sample|redacted|x{4,}|password|secret|token)$/i;
const commentLine = /^\s*(?:\/\/|#|\*|<!--|--)/;

const nonPlaceholderSecret: RuleValidator = (match, sourceLine) => {
  const value = (match[1] ?? match[0] ?? "").toLowerCase();
  return !placeholderSecret.test(value) && !commentLine.test(sourceLine);
};

const skipComment: RuleValidator = (_match, sourceLine) => !commentLine.test(sourceLine);

const securitySensitiveRandom: RuleValidator = (_match, sourceLine) => {
  if (commentLine.test(sourceLine)) return false;
  return /(?:token|secret|password|passwd|session|csrf|otp|nonce|salt|api[_-]?key|auth|cookie|credential)/i.test(sourceLine);
};

const jwtDecodeWithoutVerify: RuleValidator = (_match, sourceLine) => {
  if (commentLine.test(sourceLine)) return false;
  return !/\b(?:verify|verifyJwt|jwtVerify|getUser)\b/.test(sourceLine);
};

const githubEventEnvBinding = /^\s*[A-Za-z_][\w-]*:\s*\$\{\{?\s*github\.event\./;
const executableWorkflowKey = /^\s*(?:run|script|shell)\s*:/i;

const skipGithubEventEnvBinding: RuleValidator = (_match, sourceLine) => {
  if (commentLine.test(sourceLine)) return false;
  return executableWorkflowKey.test(sourceLine) || !githubEventEnvBinding.test(sourceLine);
};

const ruleValidators: Record<string, RuleValidator> = {
  non_placeholder_secret: nonPlaceholderSecret,
  skip_comment: skipComment,
  security_sensitive_random: securitySensitiveRandom,
  jwt_decode_without_verify: jwtDecodeWithoutVerify,
  skip_github_event_env_binding: skipGithubEventEnvBinding,
};

function compileRules(): BuiltinRule[] {
  if (ruleData.schemaVersion !== 1 || !Array.isArray(ruleData.rules)) {
    throw new Error("Unsupported built-in security rule schema.");
  }

  const ids = new Set<string>();
  return (ruleData.rules as RuleDefinition[]).map((definition) => {
    if (!definition.id || ids.has(definition.id)) {
      throw new Error(`Duplicate or missing built-in security rule id: ${definition.id}`);
    }
    if (!definition.flags.includes("g")) {
      throw new Error(`Built-in security rule ${definition.id} must use the global regex flag.`);
    }
    if (!Number.isFinite(definition.score) || definition.score < 0 || definition.score > 100) {
      throw new Error(`Built-in security rule ${definition.id} has an invalid score.`);
    }
    const validator = definition.validator ? ruleValidators[definition.validator] : undefined;
    if (definition.validator && !validator) {
      throw new Error(`Built-in security rule ${definition.id} references an unknown validator.`);
    }

    ids.add(definition.id);
    return {
      id: definition.id,
      pattern: new RegExp(definition.pattern, definition.flags),
      severity: definition.severity,
      score: definition.score,
      category: definition.category,
      message: definition.message,
      suggestion: definition.suggestion,
      validator,
    };
  });
}

export const builtinRulePack = Object.freeze({
  schemaVersion: ruleData.schemaVersion,
  rulesetVersion: ruleData.rulesetVersion,
  rules: Object.freeze(compileRules()),
});

export function redactBuiltinSnippet(category: BuiltinRule["category"], snippet: string) {
  return category === "secrets" ? "[redacted]" : snippet;
}
