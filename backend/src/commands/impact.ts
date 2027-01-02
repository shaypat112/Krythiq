import path from "node:path";
import { realpath, stat } from "node:fs/promises";
import { findImportImpact } from "../code-intelligence/impact.js";
import { buildDependencyGraph } from "../code-intelligence/graph.js";
import { extractModuleFacts, isSupportedModule } from "../code-intelligence/extract.js";
import { buildModuleResolutionIndex } from "../code-intelligence/resolution.js";
import { defaultDepthBudget, inventoryLocalDirectory } from "../scan-core/index.js";

type ImpactOptions = { file: string; format: "text" | "json" };

export async function impactCommand(scanPath: string = ".", options: ImpactOptions) {
  const root = await realpath(path.resolve(scanPath)).catch(() => null);
  if (!root || !(await stat(root)).isDirectory()) {
    console.error("Error: impact path must be an existing directory.");
    process.exitCode = 2;
    return;
  }
  const relative = path.relative(root, path.resolve(root, options.file));
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    console.error("Error: --file must identify a file within the analysis directory.");
    process.exitCode = 2;
    return;
  }
  const target = relative.split(path.sep).join("/");
  const inventory = await inventoryLocalDirectory(root, { budget: defaultDepthBudget("standard", 5000) });
  const graph = buildDependencyGraph(
    inventory.files.filter((file) => isSupportedModule(file.path)).map(extractModuleFacts),
    buildModuleResolutionIndex(inventory.files),
  );
  const impact = findImportImpact(graph, target);
  if (!impact.found) {
    console.error("Error: the requested file is not in the loaded JavaScript/TypeScript module inventory.");
    process.exitCode = 2;
    return;
  }
  const caveats = [
    "Paths describe static imports, not confirmed runtime or behavioral impact.",
    "Dynamic loading, framework conventions, external consumers, and unsupported files may be missing.",
    "Non-default TypeScript/JavaScript config files, config inheritance, and Git ignore rules are not fully modeled.",
    ...(inventory.skippedByPolicy ? [`${inventory.skippedByPolicy} file or directory entr${inventory.skippedByPolicy === 1 ? "y was" : "ies were"} skipped by inventory policy.`] : []),
    ...(inventory.unsupported ? [`${inventory.unsupported} unsupported file(s) were not analyzed.`] : []),
    ...(inventory.skippedByLimits ? [`${inventory.skippedByLimits} file(s) exceeded inventory limits.`] : []),
    ...(inventory.failedReads ? [`${inventory.failedReads} file(s) could not be read.`] : []),
    ...(impact.truncated ? ["Results reached the depth or file limit."] : []),
  ];
  const report = {
    schemaVersion: 1,
    provenance: { analyzer: "krythiq-module-graph", source: "local-working-tree", revision: null },
    target,
    relationship: "resolved-module-dependency" as const,
    maxDepth: 5,
    maxFiles: 500,
    paths: impact.paths,
    truncated: impact.truncated,
    inventory: { loaded: inventory.files.length, skippedByPolicy: inventory.skippedByPolicy, unsupported: inventory.unsupported, skippedByLimits: inventory.skippedByLimits, failedReads: inventory.failedReads },
    diagnostics: graph.diagnostics,
    caveats,
  };
  if (options.format === "json") {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log(`Static import impact: ${target}\n`);
  if (!impact.paths.length) console.log("No importers found in the loaded graph.");
  for (const item of impact.paths) {
    console.log(`${item.file} (${item.distance} ${item.distance === 1 ? "edge" : "edges"})`);
    for (const edge of item.edges) console.log(`  ${edge.from}:${edge.line} → ${edge.to} (${edge.kind})`);
  }
  console.log(`\n${caveats.join("\n")}`);
  if (graph.diagnostics.length) console.log(`${graph.diagnostics.length} graph diagnostic(s); use --format json for details.`);
}
