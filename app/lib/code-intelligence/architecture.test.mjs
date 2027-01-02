import assert from "node:assert/strict";
import test from "node:test";

import { analyzeFileReachability } from "./analyze.ts";
import { analyzeComplexity } from "./complexity.ts";
import { findCycles, measureCoupling } from "./architecture.ts";

const file = (path, content = "export const value = 1") => ({ path, content });

test("reports one circular-dependency finding per strongly connected component", () => {
  const result = analyzeFileReachability([
    file("package.json", JSON.stringify({ main: "./index.ts" })),
    file("index.ts", "import './a'"),
    file("a.ts", "import './b'"),
    file("b.ts", "import './c'"),
    file("c.ts", "import './a'"),
  ], { includeArchitecture: true });
  const cycles = result.findings.filter((finding) => finding.type === "CIRCULAR_DEPENDENCY");
  assert.equal(cycles.length, 1);
  assert.match(cycles[0].evidence.join(" "), /a\.ts/);
  assert.equal(cycles[0].autoFixSafe, false);
});

test("does not emit a cycle finding for a simple acyclic import", () => {
  const analysis = analyzeFileReachability([
    file("package.json", JSON.stringify({ main: "./index.ts" })),
    file("index.ts", "import './a'"),
    file("a.ts", "export const value = 1"),
  ]);
  assert.equal(findCycles(analysis.graph).length, 0);
});

test("reports a closed, deterministic path in a branched cycle group", () => {
  const analysis = analyzeFileReachability([
    file("a.ts", "import './b'"),
    file("b.ts", "import './c'; import './a'"),
    file("c.ts", "import './d'"),
    file("d.ts", "import './b'"),
  ], { explicitEntryPoints: ["a.ts"], includeArchitecture: true });
  const [cycle] = findCycles(analysis.graph);
  const path = cycle.representativePath;
  assert.deepEqual(path, ["a.ts", "b.ts", "a.ts"]);
  assert.ok(path.slice(0, -1).every((from, index) =>
    cycle.edges.some((edge) => edge.from === from && edge.to === path[index + 1]),
  ));
  assert.ok(analysis.findings.some((finding) => finding.type === "CIRCULAR_DEPENDENCY" && finding.evidence.includes("Representative cycle: a.ts -> b.ts -> a.ts.")));

  const reordered = {
    ...analysis.graph,
    outgoing: new Map([...analysis.graph.outgoing].reverse().map(([file, edges]) => [file, [...edges].reverse()])),
  };
  assert.deepEqual(findCycles(reordered)[0].representativePath, path);
});

test("reports a self-import as a closed cycle", () => {
  const analysis = analyzeFileReachability([file("a.ts", "import './a'")], { explicitEntryPoints: ["a.ts"] });
  assert.deepEqual(findCycles(analysis.graph)[0].representativePath, ["a.ts", "a.ts"]);
});

test("flags a UI module that imports server internals", () => {
  const result = analyzeFileReachability([
    file("package.json", JSON.stringify({ main: "./app/page.tsx" })),
    file("app/page.tsx", "import { secret } from '../app/lib/server/auth'; export default function Page() { return secret }"),
    file("app/lib/server/auth.ts", "export const secret = 1"),
  ], { includeArchitecture: true });
  assert.ok(result.findings.some((finding) => finding.type === "ARCHITECTURE_BOUNDARY_VIOLATION"));
});

test("measures fan-in and fan-out from resolved project imports", () => {
  const analysis = analyzeFileReachability([
    file("package.json", JSON.stringify({ main: "./index.ts" })),
    file("index.ts", "import './a'; import './b'"),
    file("a.ts", "import './shared'"),
    file("b.ts", "import './shared'"),
    file("shared.ts", "export const value = 1"),
  ]);
  const shared = measureCoupling(analysis.graph).find((item) => item.file === "shared.ts");
  assert.equal(shared?.fanIn, 2);
  assert.equal(shared?.fanOut, 0);
});

test("complexity hotspots explain the measured metric and keep caveats", () => {
  const source = `export function classify(value) {
    if (value > 10) {
      if (value > 20) {
        if (value > 30) {
          if (value > 40) {
            return "high";
          }
        }
      }
    }
    return value > 0 && value < 5 ? "low" : "mid";
  }`;
  const result = analyzeComplexity([{ path: "classify.ts", content: source }], {
    cyclomatic: 3, cognitive: 3, nesting: 2, functionLines: 80, parameters: 6, fileLines: 400,
  });
  assert.ok(result.findings.some((finding) => finding.type === "CYCLOMATIC_COMPLEXITY_HOTSPOT"));
  assert.ok(result.findings.every((finding) => finding.caveats.some((caveat) => /not automatically a defect/.test(caveat))));
  assert.equal(result.functions[0].cyclomatic > 3, true);
});
