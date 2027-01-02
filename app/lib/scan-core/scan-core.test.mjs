import assert from "node:assert/strict";
import { mkdtemp, mkdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { analyzersForDepth, depthCapabilities, readScanDepth } from "./depth.ts";
import { buildCoverageReport, completenessState, emptyCoverageCounts } from "./coverage.ts";
import { dedupeFindings, normalizeAndDedupe, normalizeFinding, stableFindingFingerprint, toLegacyFinding } from "./finding.ts";
import { inventoryLocalDirectory, shouldIncludeInScope } from "./inventory.ts";
import { runFindingPipeline } from "./pipeline.ts";

test("scan depth is independent of commercial scan tiers", () => {
  assert.equal(readScanDepth("quick"), "quick");
  assert.equal(readScanDepth("standard"), "standard");
  assert.equal(readScanDepth("deep"), "deep");
  assert.equal(readScanDepth("high"), null);
  assert.equal(depthCapabilities("quick").moduleGraph, false);
  assert.equal(depthCapabilities("standard").structuralDuplicates, true);
  assert.equal(depthCapabilities("deep").nearDuplicates, true);
  assert.equal(depthCapabilities("deep").cloneFamilies, true);
});

test("depth selects analyzers without treating depth as AI token use", () => {
  const quick = analyzersForDepth("quick", "all");
  assert.ok(quick.analyzersRun.includes("security-rules"));
  assert.ok(quick.analyzersSkipped.some((item) => item.analyzerId === "module-graph"));
  const deep = analyzersForDepth("deep", "all");
  assert.ok(deep.analyzersRun.includes("clone-families"));
  assert.ok(deep.analyzersRun.includes("architecture"));
  const frontend = analyzersForDepth("standard", "frontend");
  assert.ok(frontend.analyzersSkipped.some((item) => item.analyzerId === "dependency-advisories"));
});

test("legacy findings gain the shared contract without dropping old fields", () => {
  const normalized = normalizeFinding({
    file: "src/app.ts",
    line: 12,
    severity: "high",
    score: 75,
    type: "EVAL",
    message: "Avoid eval",
    snippet: "eval(input)",
    suggestion: "Use a safe parser.",
    source: "regex",
    category: "code",
    confidence: "high",
    advisoryId: "KRYTHIQ-EVAL",
    technicalDetails: "Matched EVAL.",
  });
  assert.equal(normalized.schemaVersion, 2);
  assert.equal(normalized.ruleId, "EVAL");
  assert.equal(normalized.startLine, 12);
  assert.equal(normalized.endLine, 12);
  assert.equal(normalized.deterministic, true);
  assert.equal(normalized.recommendation, "Use a safe parser.");
  const legacy = toLegacyFinding(normalized);
  assert.equal(legacy.type, "EVAL");
  assert.equal(legacy.line, 12);
  assert.equal(legacy.message, "Avoid eval");
  assert.equal(legacy.suggestion, "Use a safe parser.");
});

test("fingerprints stay stable when only the line number changes", () => {
  const first = stableFindingFingerprint({ ruleId: "EVAL", file: "src/app.ts", evidenceKey: "eval(input)" });
  const second = stableFindingFingerprint({ ruleId: "EVAL", file: "src/app.ts", evidenceKey: "eval(input)" });
  const moved = normalizeFinding({
    file: "src/app.ts",
    line: 40,
    severity: "high",
    type: "EVAL",
    message: "Avoid eval",
    snippet: "eval(input)",
    source: "regex",
  });
  const original = normalizeFinding({
    file: "src/app.ts",
    line: 12,
    severity: "high",
    type: "EVAL",
    message: "Avoid eval",
    snippet: "eval(input)",
    source: "regex",
  });
  assert.equal(first, second);
  assert.equal(original.fingerprint, moved.fingerprint);
});

test("identical findings from multiple analyzers merge and keep contributing evidence", () => {
  const merged = normalizeAndDedupe([
    {
      file: "src/app.ts",
      line: 4,
      severity: "high",
      type: "EVAL",
      message: "Avoid eval",
      snippet: "eval(input)",
      source: "regex",
      evidence: ["Matched Krythiq rule EVAL."],
    },
    {
      file: "src/app.ts",
      line: 4,
      severity: "high",
      type: "EVAL",
      message: "Avoid eval",
      snippet: "eval(input)",
      source: "semgrep",
      evidence: ["Semgrep reported eval."],
    },
  ]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].contributingAnalyzers.map((item) => item.analyzerId).sort(), ["security-rules", "semgrep"]);
  assert.equal(merged[0].evidence.length >= 2, true);
});

test("redacted secrets on different lines stay separate findings", () => {
  const merged = normalizeAndDedupe([
    { file: "src/secrets.ts", line: 2, severity: "critical", type: "HARDCODED_SECRET", message: "Secret detected", snippet: "[redacted]", source: "regex", category: "secrets" },
    { file: "src/secrets.ts", line: 8, severity: "critical", type: "HARDCODED_SECRET", message: "Secret detected", snippet: "[redacted]", source: "regex", category: "secrets" },
  ]);
  assert.equal(merged.length, 2);
});

test("unrelated findings are not merged just because their text looks similar", () => {
  const merged = dedupeFindings([
    normalizeFinding({ file: "a.ts", line: 1, severity: "high", type: "EVAL", message: "Avoid eval", snippet: "eval(a)", source: "regex" }),
    normalizeFinding({ file: "b.ts", line: 1, severity: "high", type: "EVAL", message: "Avoid eval", snippet: "eval(a)", source: "regex" }),
    normalizeFinding({ file: "a.ts", line: 8, severity: "medium", type: "XSS_RISK", message: "Avoid eval", snippet: "innerHTML = x", source: "regex" }),
  ]);
  assert.equal(merged.length, 3);
});

test("incomplete coverage never reports a complete scan", () => {
  const counts = emptyCoverageCounts();
  counts.discovered = 10;
  counts.eligible = 8;
  counts.read = 5;
  counts.parsed = 5;
  counts.skippedByLimits = 3;
  assert.equal(completenessState(counts, 0), "partial");
  const report = buildCoverageReport({
    scope: "all",
    depth: "standard",
    counts,
    skippedLimitFiles: ["src/late.ts"],
    dependencyCoverage: { status: "unavailable", manifestsFound: 1, packagesQueried: 0, detail: "OSV timed out." },
    advisoryFreshness: { source: "osv", status: "unavailable", checkedAt: null, detail: "OSV timed out." },
    analyzersRun: ["security-rules"],
    analyzersSkipped: [],
  });
  assert.equal(report.completeness, "partial");
  assert.match(report.reasons.join(" "), /skipped because the scan reached its file or byte budget/);
  assert.match(report.reasons.join(" "), /must not be treated as vulnerability-free/);
});

test("pipeline preserves deterministic findings and reports coverage", () => {
  const result = runFindingPipeline({
    files: [{ path: "src/app.ts", content: "eval(input)" }],
    scope: "all",
    depth: "standard",
    discovered: 4,
    eligible: 3,
    skippedByLimits: 1,
    skippedLimitFiles: ["src/late.ts"],
    findings: [{
      file: "src/app.ts",
      line: 1,
      severity: "high",
      type: "EVAL",
      message: "Avoid eval",
      snippet: "eval(input)",
      source: "regex",
    }],
  });
  assert.equal(result.depth, "standard");
  assert.equal(result.findings[0].ruleId, "EVAL");
  assert.equal(result.legacyFindings[0].type, "EVAL");
  assert.equal(result.coverage.completeness, "partial");
  assert.equal(result.coverage.counts.skippedByLimits, 1);
});

test("local inventory skips escaping symlinks and reports limit skips", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "krythiq-inventory-"));
  await mkdir(path.join(root, "src"));
  await writeFile(path.join(root, "src", "app.ts"), "export const value = 1;\n");
  await writeFile(path.join(root, "src", "late.ts"), "export const late = 2;\n");
  await writeFile(path.join(root, "notes.md"), "not scanned\n");
  await symlink("/etc/passwd", path.join(root, "src", "escape.ts"));
  const inventory = await inventoryLocalDirectory(root, {
    scope: "all",
    budget: { maxFiles: 1, maxFileBytes: 1024 * 1024, maxScanBytes: 1024 * 1024, timeoutMs: 5_000 },
  });
  assert.equal(inventory.files.length, 1);
  assert.ok(inventory.skippedByLimits >= 1);
  assert.ok(inventory.unsupported >= 1);
  assert.equal(inventory.files.some((file) => file.path.includes("escape")), false);
  assert.equal(shouldIncludeInScope("components/button.tsx", "frontend"), true);
  assert.equal(shouldIncludeInScope("app/api/users/route.ts", "frontend"), false);
});

test("repeated normalization is deterministic", () => {
  const input = [{
    file: "src/app.ts",
    line: 3,
    severity: "critical",
    type: "HARDCODED_SECRET",
    message: "Secret detected",
    snippet: "[redacted]",
    source: "regex",
    category: "secrets",
  }];
  assert.deepEqual(normalizeAndDedupe(input), normalizeAndDedupe(input));
});
