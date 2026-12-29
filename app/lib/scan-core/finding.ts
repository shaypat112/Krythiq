import { createHash } from "node:crypto";

import type {
  ContributingAnalyzer,
  FindingEvidence,
  LegacyFindingInput,
  RelatedLocation,
  RemediationEffort,
  ScanConfidence,
  ScanSeverity,
  SharedFinding,
} from "./types.ts";

const SEVERITY_SCORE: Record<ScanSeverity, number> = { low: 30, medium: 55, high: 75, critical: 90 };

export function stableFindingFingerprint(input: {
  ruleId: string;
  file: string;
  affectedSymbol?: string;
  evidenceKey?: string;
}) {
  return createHash("sha256")
    .update(["krythiq-finding-v2", input.ruleId, input.file, input.affectedSymbol ?? "", input.evidenceKey ?? ""].join("\0"))
    .digest("hex");
}

export function legacyFindingFingerprint(type: string, file: string, symbol?: string) {
  return createHash("sha256")
    .update(["krythiq-finding-v1", type, file, symbol ?? ""].join("\0"))
    .digest("hex");
}

function asEvidence(value: Array<string | FindingEvidence> | undefined, file: string, startLine: number): FindingEvidence[] {
  if (!value?.length) return [];
  return value.map((item) => typeof item === "string"
    ? { kind: "pattern" as const, detail: item, file, startLine }
    : item);
}

function relatedLocations(finding: LegacyFindingInput): RelatedLocation[] {
  return (finding.relatedLocations ?? []).map((location) => ({
    file: location.file,
    startLine: location.startLine ?? location.line ?? 1,
    endLine: location.endLine,
    symbol: location.symbol,
  }));
}

function analyzerIdFor(finding: LegacyFindingInput) {
  if (finding.analyzerId) return finding.analyzerId;
  if (finding.source === "code-graph") return "module-graph";
  if (finding.source === "regex" || finding.source === "builtin-rules") return "security-rules";
  if (finding.source === "rules") return "custom-rules";
  if (finding.source === "semgrep") return "semgrep";
  if (finding.source === "npm-audit") return "npm-audit";
  if (finding.source === "ai") return "ai-enrichment";
  return finding.source ?? "unknown";
}

function categoryFor(finding: LegacyFindingInput) {
  if (finding.category) return finding.category;
  if (finding.type?.includes("SECRET") || finding.type?.includes("TOKEN") || finding.type === "PRIVATE_KEY" || finding.type === "TRACKED_ENV_FILE") {
    return "secrets";
  }
  if (finding.type?.startsWith("UNUSED_") || finding.type?.includes("DUPLICATE") || finding.type?.includes("RESIDUE")) return "maintainability";
  if (finding.type === "DEPENDENCY_VULNERABILITY" || finding.type?.startsWith("NPM_AUDIT_")) return "dependency";
  return "security";
}

function confidenceFor(finding: LegacyFindingInput): ScanConfidence {
  if (finding.confidence === "high" || finding.confidence === "medium" || finding.confidence === "low") return finding.confidence;
  return finding.source === "ai" ? "low" : "medium";
}

function effortFor(severity: ScanSeverity): RemediationEffort {
  if (severity === "critical" || severity === "high") return "medium";
  return "low";
}

function evidenceKey(finding: LegacyFindingInput, startLine: number) {
  if (finding.symbol || finding.affectedSymbol) return finding.symbol ?? finding.affectedSymbol ?? "";
  if (finding.snippet) return createHash("sha256").update(finding.snippet).digest("hex").slice(0, 16);
  return `line:${startLine}`;
}

export function normalizeFinding(finding: LegacyFindingInput): SharedFinding {
  const ruleId = finding.ruleId ?? finding.type ?? "UNKNOWN";
  const startLine = Math.max(1, finding.startLine ?? finding.line ?? 1);
  const endLine = Math.max(startLine, finding.endLine ?? startLine);
  const affectedSymbol = finding.affectedSymbol ?? finding.symbol;
  const title = finding.title ?? finding.message ?? ruleId;
  const summary = finding.summary ?? finding.message ?? title;
  const recommendation = finding.recommendation ?? finding.suggestion ?? "Review this finding and apply the documented remediation.";
  const analyzerId = analyzerIdFor(finding);
  const evidence = asEvidence(finding.evidence, finding.file, startLine);
  if (finding.snippet && !evidence.some((item) => item.detail.includes(finding.snippet!))) {
    evidence.push({ kind: "pattern", detail: finding.snippet, file: finding.file, startLine, endLine });
  }
  const fingerprint = finding.fingerprint ?? stableFindingFingerprint({
    ruleId,
    file: finding.file,
    affectedSymbol,
    evidenceKey: evidenceKey(finding, startLine),
  });
  const deterministic = finding.deterministic ?? finding.source !== "ai";
  const contributingAnalyzers: ContributingAnalyzer[] = [{ analyzerId, ruleId, evidence }];

  return {
    schemaVersion: 2,
    fingerprint,
    ruleId,
    category: categoryFor(finding),
    severity: finding.severity,
    confidence: confidenceFor(finding),
    title,
    summary,
    technicalDetails: finding.technicalDetails ?? summary,
    file: finding.file,
    startLine,
    endLine,
    affectedSymbol,
    relatedLocations: relatedLocations(finding),
    evidence,
    caveats: finding.caveats ?? [],
    recommendation,
    suggestedAction: finding.suggestedAction ?? "review",
    remediationEffort: effortFor(finding.severity),
    analyzerId,
    contributingAnalyzers,
    deterministic,
    changeStatus: finding.changeStatus,
    score: finding.score ?? SEVERITY_SCORE[finding.severity],
    snippet: finding.snippet,
    advisoryId: finding.advisoryId,
    source: finding.source,
    autoFixSafe: finding.autoFixSafe ?? false,
  };
}

export function toLegacyFinding(finding: SharedFinding) {
  return {
    schemaVersion: finding.schemaVersion,
    fingerprint: finding.fingerprint,
    file: finding.file,
    line: finding.startLine,
    startLine: finding.startLine,
    endLine: finding.endLine,
    severity: finding.severity,
    score: finding.score,
    type: finding.ruleId,
    ruleId: finding.ruleId,
    symbol: finding.affectedSymbol,
    affectedSymbol: finding.affectedSymbol,
    message: finding.summary,
    title: finding.title,
    summary: finding.summary,
    snippet: finding.snippet,
    suggestion: finding.recommendation,
    recommendation: finding.recommendation,
    source: finding.source ?? (finding.deterministic ? "regex" : "ai"),
    category: finding.category === "secrets" ? "secrets" as const : "code" as const,
    confidence: finding.confidence,
    advisoryId: finding.advisoryId,
    technicalDetails: finding.technicalDetails,
    evidence: finding.evidence.map((item) => item.detail),
    caveats: finding.caveats,
    suggestedAction: finding.suggestedAction,
    autoFixSafe: finding.autoFixSafe ?? false,
    changeStatus: finding.changeStatus,
    relatedLocations: finding.relatedLocations.map((location) => ({
      file: location.file,
      symbol: location.symbol ?? "",
      line: location.startLine,
    })),
    analyzerId: finding.analyzerId,
    contributingAnalyzers: finding.contributingAnalyzers,
    deterministic: finding.deterministic,
    remediationEffort: finding.remediationEffort,
    aiEnrichment: finding.aiEnrichment,
  };
}

function sameUnderlyingIssue(left: SharedFinding, right: SharedFinding) {
  if (left.ruleId !== right.ruleId || left.file !== right.file) return false;
  if ((left.affectedSymbol ?? "") !== (right.affectedSymbol ?? "")) return false;
  if (left.advisoryId && right.advisoryId && left.advisoryId !== right.advisoryId) return false;
  if (left.startLine === right.startLine) return true;
  const leftSnippet = left.snippet?.trim();
  const rightSnippet = right.snippet?.trim();
  return Boolean(leftSnippet && rightSnippet && leftSnippet === rightSnippet);
}

export function dedupeFindings(findings: SharedFinding[]) {
  const merged: SharedFinding[] = [];
  for (const finding of findings) {
    const existing = merged.find((candidate) => sameUnderlyingIssue(candidate, finding));
    if (!existing) {
      merged.push({
        ...finding,
        contributingAnalyzers: [...finding.contributingAnalyzers],
        evidence: [...finding.evidence],
        caveats: [...finding.caveats],
        relatedLocations: [...finding.relatedLocations],
      });
      continue;
    }
    for (const contributor of finding.contributingAnalyzers) {
      if (!existing.contributingAnalyzers.some((item) => item.analyzerId === contributor.analyzerId && item.ruleId === contributor.ruleId)) {
        existing.contributingAnalyzers.push(contributor);
      }
    }
    for (const item of finding.evidence) {
      if (!existing.evidence.some((current) => current.detail === item.detail && current.file === item.file && current.startLine === item.startLine)) {
        existing.evidence.push(item);
      }
    }
    for (const caveat of finding.caveats) {
      if (!existing.caveats.includes(caveat)) existing.caveats.push(caveat);
    }
    if (finding.score > existing.score) existing.score = finding.score;
    if (severityRank(finding.severity) > severityRank(existing.severity)) existing.severity = finding.severity;
    if (confidenceRank(finding.confidence) > confidenceRank(existing.confidence)) existing.confidence = finding.confidence;
    existing.deterministic = existing.deterministic && finding.deterministic;
  }
  return merged.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file) || a.startLine - b.startLine);
}

export function validateFindingEvidence(finding: SharedFinding): SharedFinding {
  const caveats = [...finding.caveats];
  if (!finding.file) caveats.push("Finding is missing an affected file path.");
  if (finding.startLine < 1) caveats.push("Finding is missing a valid start line.");
  if (finding.deterministic && finding.evidence.length === 0) {
    caveats.push("Deterministic finding has no recorded evidence.");
  }
  const confidence = finding.deterministic && finding.evidence.length === 0 && finding.confidence === "high"
    ? "medium"
    : finding.confidence;
  return { ...finding, caveats, confidence };
}

export function normalizeAndDedupe(findings: LegacyFindingInput[]) {
  return dedupeFindings(findings.map(normalizeFinding).map(validateFindingEvidence));
}

function severityRank(severity: ScanSeverity) {
  return SEVERITY_SCORE[severity];
}

function confidenceRank(confidence: ScanConfidence) {
  return confidence === "high" ? 3 : confidence === "medium" ? 2 : 1;
}
