import { findingFingerprint } from "./report.ts";
import type { AnalysisDiagnostic, DependencyGraph } from "./types.ts";

export type ArchitectureBoundary = {
  id: string;
  from: RegExp;
  forbidden: RegExp;
  message: string;
};

export type ModuleCoupling = {
  file: string;
  fanIn: number;
  fanOut: number;
  reverseDependents: number;
  unresolvedImports: number;
};

export type CycleReport = {
  id: string;
  members: string[];
  edges: Array<{ from: string; to: string; line: number }>;
  representativePath: string[];
};

const DEFAULT_BOUNDARIES: ArchitectureBoundary[] = [
  {
    id: "client-no-server-internals",
    from: /(?:^|\/)(?:components|app)\/.+\.(?:tsx|jsx)$/i,
    forbidden: /(?:^|\/)(?:app\/lib\/server|server|prisma|database|db)(?:\/|$)/i,
    message: "A UI module imports a server or database internal path.",
  },
  {
    id: "shared-no-app",
    from: /(?:^|\/)(?:packages|lib|shared)\//i,
    forbidden: /(?:^|\/)(?:app|pages|src\/app)\//i,
    message: "A shared package imports application delivery code.",
  },
];

export function analyzeArchitecture(input: {
  graph: DependencyGraph;
  reachable: Set<string>;
  diagnostics: AnalysisDiagnostic[];
  boundaries?: ArchitectureBoundary[];
  clientFiles?: Set<string>;
}) {
  const cycles = findCycles(input.graph);
  const coupling = measureCoupling(input.graph);
  const findings = [
    ...cycles.map((cycle) => ({
      schemaVersion: 1 as const,
      fingerprint: findingFingerprint("CIRCULAR_DEPENDENCY", cycle.members[0], cycle.id),
      file: cycle.members[0],
      line: cycle.edges[0]?.line ?? 1,
      severity: "medium" as const,
      score: 55,
      type: "CIRCULAR_DEPENDENCY" as const,
      message: `Circular import involving ${cycle.members.length} modules`,
      suggestion: "Break the cycle by extracting shared types or inverting one dependency.",
      source: "code-graph" as const,
      category: "code" as const,
      confidence: "high" as const,
      evidence: [
        `Strongly connected component ${cycle.id} contains ${cycle.members.join(", ")}.`,
        `Representative cycle: ${cycle.representativePath.join(" -> ")}.`,
        ...cycle.edges.slice(0, 6).map((edge) => `${edge.from} imports ${edge.to} at line ${edge.line}.`),
      ],
      caveats: ["One finding is emitted per cycle group, not once per elementary cycle."],
      suggestedAction: "review-architecture" as const,
      autoFixSafe: false as const,
      relatedLocations: cycle.members.slice(1).map((file) => ({ file, symbol: "", line: 1 })),
      technicalDetails: "Cycles are computed with Tarjan strongly connected components over resolved project imports.",
    })),
    ...detectBoundaryViolations(input.graph, input.boundaries ?? DEFAULT_BOUNDARIES, input.clientFiles),
    ...coupling
      .filter((item) => item.fanIn >= 8 || item.fanOut >= 12)
      .map((item) => ({
        schemaVersion: 1 as const,
        fingerprint: findingFingerprint("HIGH_COUPLING_HOTSPOT", item.file),
        file: item.file,
        line: 1,
        severity: "low" as const,
        score: 30,
        type: "HIGH_COUPLING_HOTSPOT" as const,
        message: `${item.file} is a coupling hotspot`,
        suggestion: "Review whether this module has too many dependents or dependencies for safe change.",
        source: "code-graph" as const,
        category: "code" as const,
        confidence: "medium" as const,
        evidence: [
          `Fan-in ${item.fanIn}: project modules that import this file.`,
          `Fan-out ${item.fanOut}: project modules this file imports.`,
          `Reverse dependents ${item.reverseDependents}.`,
          `Unresolved imports ${item.unresolvedImports}.`,
        ],
        caveats: ["High coupling is a maintainability signal, not proof of a defect."],
        suggestedAction: "review-architecture" as const,
        autoFixSafe: false as const,
        technicalDetails: "Fan-in and fan-out count resolved project import edges. External packages are excluded.",
      })),
  ];

  return { cycles, coupling, findings };
}

export function findCycles(graph: DependencyGraph): CycleReport[] {
  const index = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const components: string[][] = [];
  let nextIndex = 0;

  const strongConnect = (node: string) => {
    index.set(node, nextIndex);
    lowlink.set(node, nextIndex);
    nextIndex += 1;
    stack.push(node);
    onStack.add(node);
    for (const edge of graph.outgoing.get(node) ?? []) {
      if (!edge.to || !graph.modules.has(edge.to)) continue;
      if (!index.has(edge.to)) {
        strongConnect(edge.to);
        lowlink.set(node, Math.min(lowlink.get(node)!, lowlink.get(edge.to)!));
      } else if (onStack.has(edge.to)) {
        lowlink.set(node, Math.min(lowlink.get(node)!, index.get(edge.to)!));
      }
    }
    if (lowlink.get(node) === index.get(node)) {
      const component: string[] = [];
      let current: string;
      do {
        current = stack.pop()!;
        onStack.delete(current);
        component.push(current);
      } while (current !== node);
      components.push(component.sort());
    }
  };

  for (const node of [...graph.modules.keys()].sort()) {
    if (!index.has(node)) strongConnect(node);
  }

  return components
    .filter((members) => members.length > 1 || (graph.outgoing.get(members[0]) ?? []).some((edge) => edge.to === members[0]))
    .map((members) => {
      const memberSet = new Set(members);
      const edges = members.flatMap((from) => (graph.outgoing.get(from) ?? [])
        .filter((edge) => edge.to && memberSet.has(edge.to))
        .map((edge) => ({ from, to: edge.to!, line: edge.line })));
      return {
        id: members.join("|"),
        members,
        edges,
        representativePath: representativeCycle(members, edges),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function measureCoupling(graph: DependencyGraph): ModuleCoupling[] {
  return [...graph.modules.keys()].sort().map((file) => {
    const outgoing = (graph.outgoing.get(file) ?? []).filter((edge) => edge.to);
    const incoming = graph.incoming.get(file) ?? [];
    return {
      file,
      fanIn: new Set(incoming.map((edge) => edge.from)).size,
      fanOut: new Set(outgoing.map((edge) => edge.to)).size,
      reverseDependents: new Set(incoming.map((edge) => edge.from)).size,
      unresolvedImports: (graph.outgoing.get(file) ?? []).filter((edge) => edge.specifier && !edge.to).length,
    };
  });
}

function detectBoundaryViolations(graph: DependencyGraph, boundaries: ArchitectureBoundary[], clientFiles?: Set<string>) {
  const findings = [];
  for (const [file, edges] of graph.outgoing) {
    for (const boundary of boundaries) {
      if (!boundary.from.test(file) && !(boundary.id === "client-no-server-internals" && clientFiles?.has(file))) continue;
      for (const edge of edges) {
        const target = edge.to ?? edge.specifier ?? "";
        if (!boundary.forbidden.test(target)) continue;
        findings.push({
          schemaVersion: 1 as const,
          fingerprint: findingFingerprint("ARCHITECTURE_BOUNDARY_VIOLATION", file, `${boundary.id}:${target}`),
          file,
          line: edge.line,
          severity: "medium" as const,
          score: 55,
          type: "ARCHITECTURE_BOUNDARY_VIOLATION" as const,
          message: boundary.message,
          suggestion: "Move the shared logic behind an allowed boundary or invert the dependency.",
          source: "code-graph" as const,
          category: "code" as const,
          confidence: edge.to ? "high" as const : "medium" as const,
          evidence: [
            `Boundary ${boundary.id} matched ${file}.`,
            `Import ${edge.specifier ?? target} resolves to ${target}.`,
          ],
          caveats: ["Boundary rules are project defaults and can be replaced with project-specific definitions."],
          suggestedAction: "review-architecture" as const,
          autoFixSafe: false as const,
          technicalDetails: boundary.message,
        });
      }
    }
  }
  return findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

function representativeCycle(members: string[], edges: Array<{ from: string; to: string }>) {
  const start = members[0];
  const adjacency = new Map<string, string[]>();
  for (const { from, to } of edges) {
    const targets = adjacency.get(from) ?? [];
    targets.push(to);
    adjacency.set(from, targets);
  }
  for (const targets of adjacency.values()) targets.sort();

  // A shortest path back to the start gives a real cycle even when the SCC
  // contains branches and smaller cycles that do not include the start.
  const queue = [start];
  const parent = new Map<string, string | null>([[start, null]]);
  for (let index = 0; index < queue.length; index++) {
    const current = queue[index];
    for (const next of adjacency.get(current) ?? []) {
      if (next === start) {
        const path: string[] = [];
        for (let node: string | null = current; node !== null; node = parent.get(node) ?? null) path.push(node);
        return [...path.reverse(), start];
      }
      if (parent.has(next)) continue;
      parent.set(next, current);
      queue.push(next);
    }
  }
  return [];
}
