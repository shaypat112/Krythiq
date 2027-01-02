import ts from "typescript";

import { findingFingerprint } from "./report.js";
import type { SourceInput } from "./types.js";

export type ComplexityThresholds = {
  cyclomatic: number;
  cognitive: number;
  nesting: number;
  functionLines: number;
  parameters: number;
  fileLines: number;
};

export type FunctionComplexity = {
  file: string;
  name: string;
  startLine: number;
  endLine: number;
  cyclomatic: number;
  cognitive: number;
  nesting: number;
  lines: number;
  parameters: number;
  branches: string[];
};

const DEFAULT_THRESHOLDS: ComplexityThresholds = {
  cyclomatic: 12,
  cognitive: 15,
  nesting: 4,
  functionLines: 80,
  parameters: 6,
  fileLines: 400,
};

export function analyzeComplexity(files: SourceInput[], thresholds: ComplexityThresholds = DEFAULT_THRESHOLDS) {
  const functions: FunctionComplexity[] = [];
  const findings = [];

  for (const file of files) {
    if (!/\.(?:[cm]?[jt]sx?)$/i.test(file.path)) continue;
    const lineCount = file.content.split("\n").length;
    if (lineCount > thresholds.fileLines) {
      findings.push(hotspotFinding(file.path, 1, "FILE_LENGTH_HOTSPOT", `${file.path} has ${lineCount} lines`, [
        `Measured file length: ${lineCount} lines.`,
        `Configured threshold: ${thresholds.fileLines} lines.`,
        "Large files are harder to review, but size alone is not a defect.",
      ], "Split the file by responsibility only after confirming the extra length is not generated or declarative configuration."));
    }
    const scriptKind = /\.tsx$/i.test(file.path) ? ts.ScriptKind.TSX : /\.jsx$/i.test(file.path) ? ts.ScriptKind.JSX : /\.[cm]?ts$/i.test(file.path) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
    const sourceFile = ts.createSourceFile(file.path, file.content, ts.ScriptTarget.Latest, true, scriptKind);
    const visit = (node: ts.Node) => {
      const name = functionName(node);
      if (name) {
        const metrics = measureFunction(node, sourceFile, file.path, name);
        functions.push(metrics);
        if (metrics.cyclomatic > thresholds.cyclomatic) {
          findings.push(hotspotFinding(file.path, metrics.startLine, "CYCLOMATIC_COMPLEXITY_HOTSPOT", `${name} has cyclomatic complexity ${metrics.cyclomatic}`, [
            `McCabe cyclomatic complexity: ${metrics.cyclomatic}.`,
            `Decision points: ${metrics.branches.join(", ") || "none recorded"}.`,
            `Configured threshold: ${thresholds.cyclomatic}.`,
          ], "Extract independent decisions into named helpers and cover each branch with a focused test."));
        }
        if (metrics.cognitive > thresholds.cognitive) {
          findings.push(hotspotFinding(file.path, metrics.startLine, "COGNITIVE_COMPLEXITY_HOTSPOT", `${name} has cognitive complexity ${metrics.cognitive}`, [
            `Cognitive complexity: ${metrics.cognitive}. Nested control flow increases this score more than linear statements.`,
            `Maximum nesting depth: ${metrics.nesting}.`,
            `Configured threshold: ${thresholds.cognitive}.`,
          ], "Flatten nested conditions with guard clauses and move nested branches into named functions."));
        }
        if (metrics.parameters > thresholds.parameters) {
          findings.push(hotspotFinding(file.path, metrics.startLine, "PARAMETER_COUNT_HOTSPOT", `${name} declares ${metrics.parameters} parameters`, [
            `Parameter count: ${metrics.parameters}.`,
            `Configured threshold: ${thresholds.parameters}.`,
          ], "Group related parameters into a single options object after checking all call sites."));
        }
        if (metrics.lines > thresholds.functionLines) {
          findings.push(hotspotFinding(file.path, metrics.startLine, "FUNCTION_LENGTH_HOTSPOT", `${name} is ${metrics.lines} lines long`, [
            `Function length: ${metrics.lines} lines.`,
            `Configured threshold: ${thresholds.functionLines} lines.`,
          ], "Extract cohesive steps into helpers; do not split solely to satisfy the threshold."));
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  return {
    functions: functions.sort((a, b) => b.cyclomatic - a.cyclomatic || a.file.localeCompare(b.file) || a.startLine - b.startLine),
    findings: findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line),
    thresholds,
  };
}

function measureFunction(node: ts.Node, sourceFile: ts.SourceFile, file: string, name: string): FunctionComplexity {
  const startLine = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  const endLine = sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
  let cyclomatic = 1;
  let cognitive = 0;
  let maxNesting = 0;
  const branches: string[] = [];

  const walk = (current: ts.Node, nest: number) => {
    maxNesting = Math.max(maxNesting, nest);
    if (isDecision(current)) {
      cyclomatic += 1;
      cognitive += 1 + nest;
      branches.push(`${ts.SyntaxKind[current.kind]} at line ${sourceFile.getLineAndCharacterOfPosition(current.getStart(sourceFile)).line + 1}`);
    }
    const nextNest = nest + (increasesNesting(current) ? 1 : 0);
    ts.forEachChild(current, (child) => walk(child, nextNest));
  };
  walk(node, 0);

  return {
    file,
    name,
    startLine,
    endLine,
    cyclomatic,
    cognitive,
    nesting: maxNesting,
    lines: endLine - startLine + 1,
    parameters: parameterCount(node),
    branches: branches.slice(0, 12),
  };
}

function isDecision(node: ts.Node) {
  return ts.isIfStatement(node) || ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node) ||
    ts.isWhileStatement(node) || ts.isDoStatement(node) || ts.isCaseClause(node) || ts.isCatchClause(node) ||
    ts.isConditionalExpression(node) || (ts.isBinaryExpression(node) && (
      node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
      node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
      node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
    ));
}

function increasesNesting(node: ts.Node) {
  return ts.isIfStatement(node) || ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node) ||
    ts.isWhileStatement(node) || ts.isDoStatement(node) || ts.isSwitchStatement(node) || ts.isCatchClause(node);
}

function parameterCount(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)) {
    return node.parameters.length;
  }
  if (ts.isVariableDeclaration(node) && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) {
    return node.initializer.parameters.length;
  }
  return 0;
}

function functionName(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && node.name) return node.name.text;
  if (ts.isMethodDeclaration(node) && node.name && ts.isIdentifier(node.name)) return node.name.text;
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer &&
    (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) return node.name.text;
  return null;
}

function hotspotFinding(file: string, line: number, type: string, message: string, evidence: string[], suggestion: string) {
  return {
    schemaVersion: 1 as const,
    fingerprint: findingFingerprint(type, file, `${line}`),
    file,
    line,
    severity: "low" as const,
    score: 25,
    type,
    message,
    suggestion,
    source: "code-graph" as const,
    category: "code" as const,
    confidence: "high" as const,
    evidence,
    caveats: [
      "Complexity thresholds are configurable heuristics. A large or complex function is not automatically a defect.",
      "These metrics do not invent a universal health score.",
    ],
    suggestedAction: "review-complexity" as const,
    autoFixSafe: false as const,
    technicalDetails: evidence.join(" "),
  };
}
