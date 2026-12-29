import assert from "node:assert/strict";
import test from "node:test";

import { analyzeFileReachability } from "./analyze.ts";
import { detectCloneFamilies } from "./clones.ts";

const file = (path, content = "export const value = 1") => ({ path, content });

const exactA = `export function formatName(input) {
  const trimmed = input.trim();
  const upper = trimmed.toUpperCase();
  return upper;
}`;
const exactB = `export function formatLabel(input) {
  const trimmed = input.trim();
  const upper = trimmed.toUpperCase();
  return upper;
}`;
const renamed = `export function normalize(value) {
  const cleaned = value.trim();
  const shouted = cleaned.toUpperCase();
  return shouted;
}`;
const near = `export function normalizeUser(value) {
  const cleaned = value.trim();
  console.log(cleaned);
  const shouted = cleaned.toUpperCase();
  return shouted;
}`;
const different = `export function add(left, right) {
  if (left > right) return left - right;
  return left + right;
}`;

function analyze(files, cloneDepth = "deep") {
  return analyzeFileReachability([
    file("package.json", JSON.stringify({ main: "./index.ts" })),
    file("index.ts", files.map((item) => `import './${item.path.replace(/\\.ts$/, "")}'`).join(";\n")),
    ...files,
  ], { cloneDepth, minCloneTokens: 12 });
}

test("detects exact clones even when function names differ", () => {
  const result = analyze([
    file("a.ts", exactA),
    file("b.ts", exactA.replace("formatName", "formatCopy")),
  ]);
  const clones = result.findings.filter((finding) => finding.type === "EXACT_DUPLICATE_CLONE");
  assert.equal(clones.length, 1);
  assert.equal(clones[0].autoFixSafe, false);
});

test("detects renamed clones with the existing duplicate finding type", () => {
  const result = analyze([
    file("a.ts", exactA),
    file("b.ts", renamed),
  ]);
  assert.ok(result.findings.some((finding) => finding.type === "DUPLICATE_IMPLEMENTATION_CANDIDATE" || finding.type === "EXACT_DUPLICATE_CLONE"));
});

test("detects near clones after inserted logging", () => {
  const result = analyze([
    file("a.ts", renamed),
    file("b.ts", near),
  ]);
  assert.ok(result.findings.some((finding) => finding.type === "NEAR_DUPLICATE_CLONE"));
});

test("does not treat lookalike control flow with different operators as an exact clone", () => {
  const result = analyze([
    file("a.ts", renamed),
    file("b.ts", different),
  ]);
  assert.equal(result.findings.filter((finding) => finding.type === "EXACT_DUPLICATE_CLONE" || finding.type === "NEAR_DUPLICATE_CLONE").length, 0);
});

test("standard depth keeps the original structural detector", () => {
  const result = analyzeFileReachability([
    file("package.json", JSON.stringify({ main: "./index.ts" })),
    file("index.ts", "import { first } from './first'; import { second } from './second'; console.log(first(2), second(3))"),
    file("first.ts", "export function first(input) { const adjusted = input + 1; return adjusted * 2; }"),
    file("second.ts", "export function second(value) { const result = value + 9; return result * 4; }"),
  ]);
  assert.equal(result.findings.filter((finding) => finding.type === "DUPLICATE_IMPLEMENTATION_CANDIDATE").length, 1);
});

test("clone families stay deterministic across repeated runs", () => {
  const files = [
    file("package.json", JSON.stringify({ main: "./index.ts" })),
    file("index.ts", "import './a'; import './b'"),
    file("a.ts", exactA),
    file("b.ts", exactB),
  ];
  const first = analyzeFileReachability(files, { cloneDepth: "deep", minCloneTokens: 12 });
  const second = analyzeFileReachability([...files].reverse(), { cloneDepth: "deep", minCloneTokens: 12 });
  assert.deepEqual(first.findings.map((finding) => finding.fingerprint), second.findings.map((finding) => finding.fingerprint));
});

test("generated and fixture paths are excluded from clone families", () => {
  const graphResult = analyzeFileReachability([
    file("package.json", JSON.stringify({ main: "./index.ts" })),
    file("index.ts", "import './generated/client.generated'; import './fixtures/sample'"),
    file("generated/client.generated.ts", exactA),
    file("fixtures/sample.ts", exactA),
  ], { cloneDepth: "deep", minCloneTokens: 12 });
  assert.equal(graphResult.findings.filter((finding) => String(finding.type).includes("CLONE") || finding.type === "DUPLICATE_IMPLEMENTATION_CANDIDATE").length, 0);
});

test("responsibility overlap is labeled as a candidate", () => {
  const left = `import { readFile } from 'node:fs/promises';
export async function loadConfig(path) {
  const raw = await readFile(path, 'utf8');
  const parsed = JSON.parse(raw);
  return parsed;
}`;
  const right = `import { readFile } from 'node:fs/promises';
export async function loadSettings(file) {
  const text = await readFile(file, 'utf8');
  const data = JSON.parse(text);
  return data.value;
}`;
  const analysis = analyzeFileReachability([
    file("package.json", JSON.stringify({ main: "./index.ts" })),
    file("index.ts", "import './left'; import './right'"),
    file("left.ts", left),
    file("right.ts", right),
  ], { cloneDepth: "deep", minCloneTokens: 12 });
  const overlap = analysis.findings.filter((finding) => finding.type === "RESPONSIBILITY_OVERLAP_CANDIDATE" || finding.type === "NEAR_DUPLICATE_CLONE" || finding.type === "DUPLICATE_IMPLEMENTATION_CANDIDATE");
  assert.ok(overlap.length >= 1);
  assert.ok(overlap.every((finding) => finding.autoFixSafe === false));
});

test("a renamed copy still joins a family that already has exact clones", () => {
  const result = analyze([
    file("a.ts", exactA),
    file("b.ts", exactA.replace("formatName", "formatCopy")),
    file("c.ts", renamed),
  ]);
  const related = result.findings.filter((finding) => finding.type === "EXACT_DUPLICATE_CLONE" || finding.type === "DUPLICATE_IMPLEMENTATION_CANDIDATE" || finding.type === "NEAR_DUPLICATE_CLONE");
  assert.ok(related.some((finding) => finding.file === "c.ts" || finding.relatedLocations.some((location) => location.file === "c.ts")));
});

test("regex literals keep internal whitespace during exact clone matching", () => {
  const left = `export function matchValue(input) {
    const pattern = /[ a]/;
    return pattern.test(input) && input.length > 0 && input !== "skip";
  }`;
  const right = `export function matchCopy(input) {
    const pattern = /[a]/;
    return pattern.test(input) && input.length > 0 && input !== "skip";
  }`;
  const result = analyze([file("a.ts", left), file("b.ts", right)]);
  assert.equal(result.findings.filter((finding) => finding.type === "EXACT_DUPLICATE_CLONE").length, 0);
});

test("detectCloneFamilies reports methodology and extent", () => {
  const analysis = analyzeFileReachability([
    file("package.json", JSON.stringify({ main: "./index.ts" })),
    file("index.ts", "import './a'; import './b'"),
    file("a.ts", exactA),
    file("b.ts", exactA.replace("formatName", "copyName")),
  ], { cloneDepth: "deep", minCloneTokens: 12 });
  const clones = detectCloneFamilies({
    files: [file("a.ts", exactA), file("b.ts", exactA.replace("formatName", "copyName"))],
    graph: analysis.graph,
    reachable: analysis.reachable,
    diagnostics: analysis.diagnostics,
    options: { minCloneTokens: 12, includeNear: true, includeResponsibility: false },
  });
  assert.ok(clones.families.length >= 1);
  assert.ok(clones.families[0].methodology.length > 0);
  assert.equal(clones.families[0].duplicationExtent >= 2, true);
});
