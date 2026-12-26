import { scannerPolicy, securityRuleRegistry } from "./rules/registry.ts";
import { isTrackedSecretEnvFile, redactFindingSnippet } from "./rules/validators.ts";
import { scanLevelConfig, type ScanTier } from "./scan-levels.ts";

export type RuleFinding = {
  file: string;
  line: number;
  severity: "low" | "medium" | "high" | "critical";
  score: number;
  type: string;
  message: string;
  snippet: string;
  suggestion: string;
  source: "regex";
  category: "code" | "secrets";
  confidence: "high";
  advisoryId: string;
  technicalDetails: string;
};

export function applySecurityRules(
  files: Array<{ path: string; content: string }>,
  options: { scanTier?: ScanTier; ignore?: string[] } = {},
): RuleFinding[] {
  const ignore = new Set(scannerPolicy.defaultIgnoreDirectories);
  for (const entry of options.ignore ?? []) ignore.add(entry);

  const level = scanLevelConfig[options.scanTier ?? "high"];
  const allowedRules = level.ruleIds ? new Set<string>(level.ruleIds) : null;
  const findings: RuleFinding[] = [];

  for (const file of files) {
    const segments = file.path.split("/");
    if (segments.some((segment) => ignore.has(segment))) continue;

    const content = file.content;
    const lines = content.split("\n");
    const baseName = file.path.split("/").at(-1) ?? "";
    if (isTrackedSecretEnvFile(baseName) && (!allowedRules || allowedRules.has("TRACKED_ENV_FILE"))) {
      findings.push({
        file: file.path,
        line: 1,
        severity: "high",
        score: 75,
        type: "TRACKED_ENV_FILE",
        message: "Environment file is present in the repository",
        snippet: "[contents redacted]",
        suggestion: "Remove environment files from version control, rotate exposed values, and commit a placeholder-only example file.",
        source: "regex",
        category: "secrets",
        confidence: "high",
        advisoryId: "KRYTHIQ-TRACKED_ENV_FILE",
        technicalDetails: `A tracked environment file was detected at ${file.path}. Its contents are intentionally omitted.`,
      });
    }

    for (const rule of securityRuleRegistry.rules) {
      if (allowedRules && !allowedRules.has(rule.id)) continue;
      const matches = [...content.matchAll(rule.pattern)];
      for (const match of matches) {
        const line = content.slice(0, match.index ?? 0).split("\n").length;
        const sourceLine = lines[line - 1]?.trim() ?? "";
        if (rule.validator && !rule.validator(match, sourceLine)) continue;
        findings.push({
          file: file.path,
          line,
          severity: rule.severity,
          score: rule.score,
          type: rule.id,
          message: rule.message,
          snippet: redactFindingSnippet(rule.category, sourceLine),
          suggestion: rule.suggestion,
          source: "regex",
          category: rule.category,
          confidence: "high",
          advisoryId: rule.advisoryId,
          technicalDetails: `Matched Krythiq ruleset ${securityRuleRegistry.rulesetVersion}, rule ${rule.id}, in ${file.path}:${line}.`,
        });
      }
    }
  }

  const map = new Map<string, RuleFinding>();
  for (const finding of findings) {
    const key = `${finding.file}:${finding.line}:${finding.type}`;
    if (!map.has(key)) map.set(key, finding);
  }

  return [...map.values()].sort((a, b) => b.score - a.score);
}
