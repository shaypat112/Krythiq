export type ScanScope = "frontend" | "backend" | "all";
export type ScanDepth = "quick" | "standard" | "deep";
export type ScanSeverity = "low" | "medium" | "high" | "critical";
export type ScanConfidence = "high" | "medium" | "low";
export type CompletenessState = "complete" | "partial" | "failed";
export type ChangeStatus = "new" | "existing" | "not-compared";
export type RemediationEffort = "low" | "medium" | "high";

export type RelatedLocation = {
  file: string;
  startLine: number;
  endLine?: number;
  symbol?: string;
};

export type FindingEvidence = {
  kind: "pattern" | "location" | "graph" | "advisory" | "inventory" | "metric";
  detail: string;
  file?: string;
  startLine?: number;
  endLine?: number;
};

export type FindingSuppression = {
  status: "none" | "reviewed" | "false_positive" | "ignored";
  reason?: string;
};

export type AiEnrichment = {
  provider: string;
  model?: string;
  summary: string;
  generatedAt?: string;
};

export type ContributingAnalyzer = {
  analyzerId: string;
  ruleId: string;
  evidence: FindingEvidence[];
};

export type SharedFinding = {
  schemaVersion: 2;
  fingerprint: string;
  ruleId: string;
  category: string;
  severity: ScanSeverity;
  confidence: ScanConfidence;
  title: string;
  summary: string;
  technicalDetails: string;
  file: string;
  startLine: number;
  endLine: number;
  affectedSymbol?: string;
  relatedLocations: RelatedLocation[];
  evidence: FindingEvidence[];
  caveats: string[];
  recommendation: string;
  suggestedAction: string;
  remediationEffort: RemediationEffort;
  analyzerId: string;
  contributingAnalyzers: ContributingAnalyzer[];
  deterministic: boolean;
  aiEnrichment?: AiEnrichment;
  changeStatus?: ChangeStatus;
  suppression?: FindingSuppression;
  score: number;
  snippet?: string;
  advisoryId?: string;
  source?: string;
  autoFixSafe?: boolean;
};

export type LegacyFindingInput = {
  schemaVersion?: number;
  fingerprint?: string;
  file: string;
  line?: number;
  startLine?: number;
  endLine?: number;
  severity: ScanSeverity;
  score?: number;
  type?: string;
  ruleId?: string;
  symbol?: string;
  affectedSymbol?: string;
  message?: string;
  title?: string;
  summary?: string;
  snippet?: string;
  suggestion?: string;
  recommendation?: string;
  source?: string;
  category?: string;
  confidence?: ScanConfidence;
  advisoryId?: string;
  technicalDetails?: string;
  evidence?: Array<string | FindingEvidence>;
  caveats?: string[];
  suggestedAction?: string;
  autoFixSafe?: boolean;
  changeStatus?: ChangeStatus;
  relatedLocations?: Array<{ file: string; symbol?: string; line?: number; startLine?: number; endLine?: number }>;
  analyzerId?: string;
  deterministic?: boolean;
};

export type CoverageCounts = {
  discovered: number;
  eligible: number;
  read: number;
  parsed: number;
  skippedByPolicy: number;
  skippedByLimits: number;
  unsupported: number;
  failedReads: number;
  analyzerFailures: number;
};

export type DependencyCoverage = {
  status: "checked" | "skipped" | "unavailable" | "unsupported" | "offline";
  manifestsFound: number;
  packagesQueried: number;
  detail: string;
};

export type AdvisoryFreshness = {
  source: "osv" | "npm-audit" | "none";
  status: "fresh" | "unavailable" | "offline" | "not-applicable";
  checkedAt: string | null;
  detail: string;
};

export type CoverageReport = {
  schemaVersion: 1;
  scope: ScanScope;
  depth: ScanDepth;
  counts: CoverageCounts;
  completeness: CompletenessState;
  reasons: string[];
  skippedLimitFiles: string[];
  failedReadFiles: string[];
  unsupportedFiles: string[];
  dependencyCoverage: DependencyCoverage;
  advisoryFreshness: AdvisoryFreshness;
  analyzersRun: string[];
  analyzersSkipped: Array<{ analyzerId: string; reason: string }>;
};

export type ScanBudget = {
  maxFiles: number;
  maxFileBytes: number;
  maxScanBytes: number;
  timeoutMs: number;
};

export type DepthCapabilities = {
  depth: ScanDepth;
  securityRules: boolean;
  dependencyAdvisories: boolean;
  moduleGraph: boolean;
  unusedCandidates: boolean;
  structuralDuplicates: boolean;
  nearDuplicates: boolean;
  cloneFamilies: boolean;
  complexity: boolean;
  architecture: boolean;
  frontendRules: boolean;
  crossFileSecurity: boolean;
};

export type SourceFile = {
  path: string;
  content: string;
};

export type InventoryEntry = {
  path: string;
  size: number;
  eligible: boolean;
  reason?: "policy" | "limit" | "unsupported" | "scope" | "symlink" | "unreadable";
};

export type PipelineStageId =
  | "input-validation"
  | "discovery"
  | "inventory"
  | "manifests"
  | "parsing"
  | "symbols"
  | "graph"
  | "analyzers"
  | "normalization"
  | "evidence"
  | "classification"
  | "reporting";
