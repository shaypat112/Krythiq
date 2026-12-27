export type RuleValidator = (match: RegExpMatchArray, sourceLine: string) => boolean;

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

export const ruleValidators: Record<string, RuleValidator> = {
  non_placeholder_secret: nonPlaceholderSecret,
  skip_comment: skipComment,
  security_sensitive_random: securitySensitiveRandom,
  jwt_decode_without_verify: jwtDecodeWithoutVerify,
  skip_github_event_env_binding: skipGithubEventEnvBinding,
};

export function isPlaceholderEnvFile(fileName: string) {
  return /(?:^|\.)(?:example|sample|template|dist)$/i.test(fileName) || fileName.endsWith(".example") || fileName.endsWith(".sample");
}

export function isTrackedSecretEnvFile(fileName: string) {
  const baseName = fileName.toLowerCase();
  if (isPlaceholderEnvFile(baseName)) return false;
  return baseName === ".env" || baseName.startsWith(".env.");
}

export function redactFindingSnippet(category: "code" | "secrets" | undefined, snippet: string) {
  return category === "secrets" ? "[redacted]" : snippet;
}
