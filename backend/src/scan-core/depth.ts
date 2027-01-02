import type { DepthCapabilities, ScanBudget, ScanDepth } from "./types.js";

const DEPTHS: ScanDepth[] = ["quick", "standard", "deep"];

export function readScanDepth(value: unknown): ScanDepth | null {
  return value === "quick" || value === "standard" || value === "deep" ? value : null;
}

export function depthCapabilities(depth: ScanDepth): DepthCapabilities {
  if (depth === "quick") {
    return {
      depth,
      securityRules: true,
      dependencyAdvisories: true,
      moduleGraph: false,
      unusedCandidates: false,
      structuralDuplicates: false,
      nearDuplicates: false,
      cloneFamilies: false,
      complexity: false,
      architecture: false,
      frontendRules: false,
      crossFileSecurity: false,
    };
  }
  if (depth === "standard") {
    return {
      depth,
      securityRules: true,
      dependencyAdvisories: true,
      moduleGraph: true,
      unusedCandidates: true,
      structuralDuplicates: true,
      nearDuplicates: false,
      cloneFamilies: false,
      complexity: false,
      architecture: false,
      frontendRules: true,
      crossFileSecurity: false,
    };
  }
  return {
    depth: "deep",
    securityRules: true,
    dependencyAdvisories: true,
    moduleGraph: true,
    unusedCandidates: true,
    structuralDuplicates: true,
    nearDuplicates: true,
    cloneFamilies: true,
    complexity: true,
    architecture: true,
    frontendRules: true,
    crossFileSecurity: true,
  };
}

export function defaultDepthBudget(depth: ScanDepth, fileCap: number): ScanBudget {
  if (depth === "quick") {
    return { maxFiles: fileCap, maxFileBytes: 512 * 1024, maxScanBytes: 12 * 1024 * 1024, timeoutMs: 20_000 };
  }
  if (depth === "standard") {
    return { maxFiles: fileCap, maxFileBytes: 1024 * 1024, maxScanBytes: 25 * 1024 * 1024, timeoutMs: 45_000 };
  }
  return { maxFiles: fileCap, maxFileBytes: 2 * 1024 * 1024, maxScanBytes: 40 * 1024 * 1024, timeoutMs: 90_000 };
}

export function analyzersForDepth(depth: ScanDepth, scope: "frontend" | "backend" | "all") {
  const capabilities = depthCapabilities(depth);
  const run: string[] = [];
  const skipped: Array<{ analyzerId: string; reason: string }> = [];

  const consider = (enabled: boolean, analyzerId: string, reason: string) => {
    if (enabled) run.push(analyzerId);
    else skipped.push({ analyzerId, reason });
  };

  consider(capabilities.securityRules, "security-rules", "Security rules are disabled for this depth.");
  consider(
    capabilities.dependencyAdvisories && scope !== "frontend",
    "dependency-advisories",
    scope === "frontend" ? "Frontend scope skips dependency advisory checks." : "Dependency advisories are disabled for this depth.",
  );
  consider(
    capabilities.moduleGraph && scope === "all",
    "module-graph",
    scope !== "all" ? "Module graph analysis runs only for full-repository scope." : "Module graph analysis is reserved for standard and deep scans.",
  );
  consider(capabilities.unusedCandidates && scope === "all", "unused-candidates", "Unused-file and unused-export candidates require a full-repository graph.");
  consider(capabilities.structuralDuplicates && scope === "all", "structural-duplicates", "Structural duplicate detection requires a full-repository graph.");
  consider(capabilities.nearDuplicates && scope === "all", "near-duplicates", "Near-duplicate detection is reserved for deep scans.");
  consider(capabilities.cloneFamilies && scope === "all", "clone-families", "Clone-family grouping is reserved for deep scans.");
  consider(capabilities.complexity, "complexity", "Complexity analysis is reserved for deep scans.");
  consider(capabilities.architecture && scope === "all", "architecture", "Architecture analysis requires a full-repository graph and deep scan depth.");
  consider(capabilities.frontendRules && scope !== "backend", "frontend-rules", scope === "backend" ? "Frontend rules are skipped for backend scope." : "Frontend rules are reserved for standard and deep scans.");
  consider(capabilities.crossFileSecurity && scope !== "frontend", "cross-file-security", "Cross-file security analysis is reserved for deep scans.");

  return { capabilities, analyzersRun: run, analyzersSkipped: skipped };
}

export function isScanDepth(value: string): value is ScanDepth {
  return DEPTHS.includes(value as ScanDepth);
}
