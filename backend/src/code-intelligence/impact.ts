import type { DependencyGraph, ResolvedModuleEdge } from "./types.js";

export type ImpactPath = {
  file: string;
  distance: number;
  edges: Array<Pick<ResolvedModuleEdge, "from" | "to" | "kind" | "line" | "specifier">>;
};

/** Returns one shortest, deterministic import path from each importer to target. */
export function findImportImpact(graph: DependencyGraph, target: string, options: { maxDepth?: number; maxFiles?: number } = {}) {
  const maxDepth = Math.max(1, Math.min(10, Math.floor(options.maxDepth ?? 5)));
  const maxFiles = Math.max(1, Math.min(1000, Math.floor(options.maxFiles ?? 500)));
  if (!graph.modules.has(target)) return { found: false, paths: [] as ImpactPath[], truncated: false };

  const visited = new Set([target]);
  const queue: Array<{ file: string; edges: ImpactPath["edges"] }> = [{ file: target, edges: [] }];
  const paths: ImpactPath[] = [];
  let truncated = false;
  for (let index = 0; index < queue.length; index++) {
    const current = queue[index];
    const incoming = [...(graph.incoming.get(current.file) ?? [])].sort((a, b) =>
      a.from.localeCompare(b.from) || a.line - b.line || a.kind.localeCompare(b.kind),
    );
    for (const edge of incoming) {
      if (visited.has(edge.from)) continue;
      if (current.edges.length >= maxDepth || paths.length >= maxFiles) {
        truncated = true;
        continue;
      }
      visited.add(edge.from);
      const edges = [{ from: edge.from, to: edge.to, kind: edge.kind, line: edge.line, specifier: edge.specifier }, ...current.edges];
      paths.push({ file: edge.from, distance: edges.length, edges });
      queue.push({ file: edge.from, edges });
    }
  }
  return { found: true, paths, truncated };
}
