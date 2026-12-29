import { analyzersForDepth, defaultDepthBudget, readScanDepth } from "./depth.js";
import { buildCoverageReport, emptyCoverageCounts } from "./coverage.js";
import { normalizeAndDedupe, toLegacyFinding } from "./finding.js";
import type {
  AdvisoryFreshness,
  CoverageReport,
  DependencyCoverage,
  LegacyFindingInput,
  PipelineStageId,
  ScanDepth,
  ScanScope,
  SharedFinding,
  SourceFile,
} from "./types.js";

export type ScanPipelineInput = {
  files: SourceFile[];
  scope?: ScanScope;
  depth?: ScanDepth | string;
  fileCap?: number;
  discovered?: number;
  eligible?: number;
  skippedByPolicy?: number;
  skippedByLimits?: number;
  unsupported?: number;
  failedReads?: number;
  skippedLimitFiles?: string[];
  failedReadFiles?: string[];
  unsupportedFiles?: string[];
  read?: number;
  parsed?: number;
  analyzerFailures?: number;
  analyzersRun?: string[];
  analyzersSkipped?: Array<{ analyzerId: string; reason: string }>;
  dependencyCoverage?: DependencyCoverage;
  advisoryFreshness?: AdvisoryFreshness;
  findings: LegacyFindingInput[];
  extraReasons?: string[];
};

export type ScanPipelineResult = {
  stages: PipelineStageId[];
  scope: ScanScope;
  depth: ScanDepth;
  findings: SharedFinding[];
  legacyFindings: ReturnType<typeof toLegacyFinding>[];
  coverage: CoverageReport;
};

const STAGES: PipelineStageId[] = [
  "input-validation",
  "discovery",
  "inventory",
  "manifests",
  "parsing",
  "symbols",
  "graph",
  "analyzers",
  "normalization",
  "evidence",
  "classification",
  "reporting",
];

export function runFindingPipeline(input: ScanPipelineInput): ScanPipelineResult {
  const scope = input.scope ?? "all";
  const depth = readScanDepth(input.depth) ?? "standard";
  const analyzers = analyzersForDepth(depth, scope);
  const counts = emptyCoverageCounts();
  counts.discovered = input.discovered ?? input.files.length;
  counts.eligible = input.eligible ?? input.files.length;
  counts.read = input.read ?? input.files.length;
  counts.parsed = input.parsed ?? counts.read;
  counts.skippedByPolicy = input.skippedByPolicy ?? 0;
  counts.skippedByLimits = input.skippedByLimits ?? 0;
  counts.unsupported = input.unsupported ?? 0;
  counts.failedReads = input.failedReads ?? 0;
  counts.analyzerFailures = input.analyzerFailures ?? 0;

  const findings = normalizeAndDedupe(input.findings);
  const coverage = buildCoverageReport({
    scope,
    depth,
    counts,
    skippedLimitFiles: input.skippedLimitFiles,
    failedReadFiles: input.failedReadFiles,
    unsupportedFiles: input.unsupportedFiles,
    dependencyCoverage: input.dependencyCoverage ?? {
      status: scope === "frontend" ? "skipped" : "checked",
      manifestsFound: 0,
      packagesQueried: 0,
      detail: scope === "frontend" ? "Frontend scope skips dependency advisory checks." : "Dependency coverage was not reported by the caller.",
    },
    advisoryFreshness: input.advisoryFreshness ?? {
      source: "none",
      status: "not-applicable",
      checkedAt: null,
      detail: "No advisory lookup was recorded for this scan.",
    },
    analyzersRun: input.analyzersRun ?? analyzers.analyzersRun,
    analyzersSkipped: input.analyzersSkipped ?? analyzers.analyzersSkipped,
    extraReasons: input.extraReasons,
  });

  return {
    stages: STAGES,
    scope,
    depth,
    findings,
    legacyFindings: findings.map(toLegacyFinding),
    coverage,
  };
}

export function defaultPipelineBudget(depth: ScanDepth, fileCap: number) {
  return defaultDepthBudget(depth, fileCap);
}
