import type {
  AdvisoryFreshness,
  CompletenessState,
  CoverageCounts,
  CoverageReport,
  DependencyCoverage,
  ScanDepth,
  ScanScope,
} from "./types.js";

export function emptyCoverageCounts(): CoverageCounts {
  return {
    discovered: 0,
    eligible: 0,
    read: 0,
    parsed: 0,
    skippedByPolicy: 0,
    skippedByLimits: 0,
    unsupported: 0,
    failedReads: 0,
    analyzerFailures: 0,
  };
}

export function completenessState(counts: CoverageCounts, analyzerFailures: number): CompletenessState {
  if (counts.read === 0 && counts.eligible > 0) return "failed";
  if (
    counts.skippedByLimits > 0 ||
    counts.failedReads > 0 ||
    counts.analyzerFailures > 0 ||
    analyzerFailures > 0 ||
    counts.parsed < counts.read
  ) {
    return "partial";
  }
  return "complete";
}

export function coverageReasons(counts: CoverageCounts, extras: string[] = []) {
  const reasons: string[] = [];
  if (counts.skippedByLimits > 0) {
    reasons.push(`${counts.skippedByLimits} eligible file${counts.skippedByLimits === 1 ? " was" : "s were"} skipped because the scan reached its file or byte budget.`);
  }
  if (counts.failedReads > 0) {
    reasons.push(`${counts.failedReads} file${counts.failedReads === 1 ? " was" : "s were"} eligible but could not be read.`);
  }
  if (counts.analyzerFailures > 0) {
    reasons.push(`${counts.analyzerFailures} analyzer${counts.analyzerFailures === 1 ? "" : "s"} failed; those checks did not complete.`);
  }
  if (counts.parsed < counts.read) {
    reasons.push(`${counts.read - counts.parsed} read file${counts.read - counts.parsed === 1 ? " was" : "s were"} not parsed successfully.`);
  }
  if (counts.unsupported > 0) {
    reasons.push(`${counts.unsupported} discovered file${counts.unsupported === 1 ? " uses" : "s use"} an unsupported language or format.`);
  }
  return [...reasons, ...extras];
}

export function buildCoverageReport(input: {
  scope: ScanScope;
  depth: ScanDepth;
  counts: CoverageCounts;
  skippedLimitFiles?: string[];
  failedReadFiles?: string[];
  unsupportedFiles?: string[];
  dependencyCoverage: DependencyCoverage;
  advisoryFreshness: AdvisoryFreshness;
  analyzersRun: string[];
  analyzersSkipped: Array<{ analyzerId: string; reason: string }>;
  extraReasons?: string[];
}): CoverageReport {
  const completeness = completenessState(input.counts, input.counts.analyzerFailures);
  const reasons = coverageReasons(input.counts, input.extraReasons);
  if (input.advisoryFreshness.status === "unavailable") {
    reasons.push("Advisory data was unavailable; dependency results are incomplete and must not be treated as vulnerability-free.");
  }
  if (input.advisoryFreshness.status === "offline") {
    reasons.push("The scan ran offline, so live advisory lookup was skipped.");
  }
  return {
    schemaVersion: 1,
    scope: input.scope,
    depth: input.depth,
    counts: input.counts,
    completeness,
    reasons,
    skippedLimitFiles: (input.skippedLimitFiles ?? []).slice(0, 50),
    failedReadFiles: (input.failedReadFiles ?? []).slice(0, 50),
    unsupportedFiles: (input.unsupportedFiles ?? []).slice(0, 50),
    dependencyCoverage: input.dependencyCoverage,
    advisoryFreshness: input.advisoryFreshness,
    analyzersRun: input.analyzersRun,
    analyzersSkipped: input.analyzersSkipped,
  };
}

export function coverageIsComplete(report: CoverageReport) {
  return report.completeness === "complete";
}
