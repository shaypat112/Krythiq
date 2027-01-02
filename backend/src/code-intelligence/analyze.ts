import { resolveEntryPoints } from "./entry-points.js";
import { extractModuleFacts, isSupportedModule } from "./extract.js";
import { buildDependencyGraph, traverseReachable } from "./graph.js";
import { normalizeProjectPath } from "./paths.js";
import { buildModuleResolutionIndex } from "./resolution.js";
import { findingFingerprint } from "./report.js";
import { detectUnusedExports } from "./symbols.js";
import { detectStructuralDuplicates } from "./duplicates.js";
import { detectCloneFamilies } from "./clones.js";
import { analyzeArchitecture } from "./architecture.js";
import { analyzeComplexity } from "./complexity.js";
import type { AnalysisDiagnostic, CodeGraphOptions, ReachabilityAnalysis, SourceInput } from "./types.js";

export function analyzeFileReachability(files: SourceInput[], options: CodeGraphOptions = {}): ReachabilityAnalysis {
  const normalizedFiles = files.map((file) => ({ ...file, path: normalizeProjectPath(file.path) }));
  const facts = normalizedFiles
    .filter((file) => isSupportedModule(file.path))
    .map(extractModuleFacts)
    .sort((a, b) => a.path.localeCompare(b.path));
  const resolution = buildModuleResolutionIndex(normalizedFiles);
  const graph = buildDependencyGraph(facts, resolution);
  const entryPoints = resolveEntryPoints({
    modules: graph.modules,
    files: normalizedFiles,
    explicit: options.explicitEntryPoints,
  });
  const diagnostics: AnalysisDiagnostic[] = [...graph.diagnostics];
  if (options.coverageComplete === false) {
    diagnostics.push({
      code: "incomplete-inventory",
      message: "Repository limits or unavailable content prevented every in-scope source file from being loaded.",
    });
  }
  if (entryPoints.length === 0) {
    diagnostics.push({
      code: "no-entry-points",
      message: "No recognized entry point was found; unused-file findings were withheld.",
    });
  }

  const reachable = traverseReachable(graph, entryPoints.map((entry) => entry.file));
  const fileFindings = entryPoints.length === 0 ? [] : facts
    .filter((fact) => !fact.generated && !reachable.has(fact.path))
    .map((fact) => {
      const directImporters = graph.incoming.get(fact.path) ?? [];
      const reachableImporters = directImporters.filter((edge) => reachable.has(edge.from));
      const hasParseError = diagnostics.some((diagnostic) => diagnostic.code === "parse-error");
      const hasUncertainty = diagnostics.some((diagnostic) =>
        diagnostic.code === "incomplete-inventory" ||
        diagnostic.code === "unknown-dynamic-import" ||
        diagnostic.code === "unresolved-import",
      );
      const confidence = hasParseError ? "low" as const : hasUncertainty ? "medium" as const : "high" as const;
      const caveats = diagnostics
        .filter((diagnostic) => diagnostic.code !== "no-entry-points")
        .map((diagnostic) => diagnostic.message)
        .filter((message, index, values) => values.indexOf(message) === index)
        .slice(0, 8);
      const evidence = [
        `Not reachable from ${entryPoints.length} recognized entry point${entryPoints.length === 1 ? "" : "s"}.`,
        `${directImporters.length} direct project importer${directImporters.length === 1 ? "" : "s"}.`,
        `${reachableImporters.length} reachable importer${reachableImporters.length === 1 ? "" : "s"}.`,
        "No package or framework entry-point registration was recognized for this file.",
      ];
      return {
        schemaVersion: 1 as const,
        fingerprint: findingFingerprint("UNUSED_FILE_CANDIDATE", fact.path),
        file: fact.path,
        line: 1,
        severity: "low" as const,
        score: 25 as const,
        type: "UNUSED_FILE_CANDIDATE" as const,
        message: "File is not reachable from a recognized application entry point",
        suggestion: "Review the file and its framework/runtime registrations before deleting it.",
        source: "code-graph" as const,
        category: "code" as const,
        confidence,
        evidence,
        caveats,
        suggestedAction: "review-for-deletion" as const,
        autoFixSafe: false as const,
        technicalDetails: `${evidence.join(" ")} ${caveats.length ? `Caveats: ${caveats.join(" ")}` : "Graph coverage contains no recorded caveats."}`,
      };
    });

  const exportFindings = entryPoints.length === 0 ? [] : detectUnusedExports({ graph, entryPoints, reachable, diagnostics });
  const duplicateFindings = entryPoints.length === 0
    ? []
    : options.cloneDepth === "deep"
      ? detectCloneFamilies({
          files: normalizedFiles,
          graph,
          reachable,
          diagnostics,
          options: { includeNear: true, includeResponsibility: true, minCloneTokens: options.minCloneTokens ?? 12 },
        }).findings
      : detectStructuralDuplicates({ graph, reachable, diagnostics });
  const architectureFindings = options.cloneDepth === "deep" || options.includeArchitecture
    ? analyzeArchitecture({ graph, reachable, diagnostics }).findings
    : [];
  const complexityFindings = options.cloneDepth === "deep" || options.includeComplexity
    ? analyzeComplexity(normalizedFiles).findings
    : [];
  return { graph, entryPoints, reachable, findings: [...fileFindings, ...exportFindings, ...duplicateFindings, ...architectureFindings, ...complexityFindings] as ReachabilityAnalysis["findings"], diagnostics };
}
