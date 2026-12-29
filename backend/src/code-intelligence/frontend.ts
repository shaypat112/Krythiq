import ts from "typescript";

import { findingFingerprint } from "./report.js";
import type { SourceInput } from "./types.js";

export type FrontendFinding = {
  schemaVersion: 1;
  fingerprint: string;
  file: string;
  line: number;
  severity: "low" | "medium" | "high";
  score: number;
  type: string;
  message: string;
  suggestion: string;
  source: "code-graph";
  category: "code";
  confidence: "high" | "medium" | "low";
  evidence: string[];
  caveats: string[];
  analyzerId: "frontend-rules";
};

const SERVER_MODULES = /^(?:node:)?(?:fs|fs\/promises|child_process|net|tls|dgram|cluster|worker_threads)$|^server-only$/;
const HOOK = /^use[A-Z0-9]/;

export function analyzeFrontend(files: SourceInput[]): FrontendFinding[] {
  const findings: FrontendFinding[] = [];
  for (const file of files) {
    if (!/\.[cm]?[jt]sx?$/.test(file.path)) continue;
    const kind = file.path.endsWith("x") ? (file.path.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.JSX) : file.path.endsWith("ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS;
    const source = ts.createSourceFile(file.path, file.content, ts.ScriptTarget.Latest, true, kind);
    const client = /^\s*["']use client["']/.test(file.content);
    const visit = (node: ts.Node, ancestors: ts.Node[]) => {
      if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
        checkJsx(file.path, source, node, ancestors, findings);
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && HOOK.test(node.expression.text)) {
        const bad = ancestors.find((ancestor) => ts.isIfStatement(ancestor) || ts.isConditionalExpression(ancestor) || ts.isForStatement(ancestor) || ts.isWhileStatement(ancestor) || ts.isDoStatement(ancestor));
        if (bad) {
          findings.push(finding(file.path, lineOf(source, node), "HOOK_IN_CONDITION", "medium", 55, "medium",
            `${node.expression.text} is called inside a condition or loop`,
            "Call hooks unconditionally at the top of the component or custom hook.",
            [`${node.expression.text} appears inside ${ts.SyntaxKind[bad.kind]}.`],
            ["A hook name alone does not prove the call is a React hook, but conditional hook calls are invalid when it is."]));
        }
      }
      if (client && ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && SERVER_MODULES.test(node.moduleSpecifier.text)) {
        findings.push(finding(file.path, lineOf(source, node), "CLIENT_SERVER_IMPORT", "high", 75, "high",
          `Client component imports server-only module ${node.moduleSpecifier.text}`,
          "Move the server-only import into a server module and pass only serializable data to the client.",
          [`"use client" file imports ${node.moduleSpecifier.text}.`],
          ["This check looks at the import specifier. It does not execute the module."]));
      }
      if (!client && isAppServerFile(file.path) && ts.isIdentifier(node) && (node.text === "window" || node.text === "document" || node.text === "localStorage")) {
        const parent = node.parent;
        const propertyName = parent && ts.isPropertyAccessExpression(parent) && parent.name === node;
        if (!propertyName) {
          findings.push(finding(file.path, lineOf(source, node), "BROWSER_API_IN_SERVER", "medium", 55, "medium",
            `${node.text} is referenced in a file that is not marked as a client component`,
            "Move browser-only code into a client component, or guard it so it cannot run on the server.",
            [`${file.path} has no "use client" directive and references ${node.text}.`],
            ["App Router files are server components unless marked otherwise. A reference is not proof the code runs during render."]));
        }
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "map") {
        checkListKey(file.path, source, node, findings);
      }
      ts.forEachChild(node, (child) => visit(child, [...ancestors, node]));
    };
    visit(source, []);
    checkComponentSize(file.path, source, findings);
  }
  return findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.type.localeCompare(b.type));
}

function checkJsx(file: string, source: ts.SourceFile, node: ts.JsxSelfClosingElement | ts.JsxOpeningElement, ancestors: ts.Node[], findings: FrontendFinding[]) {
  const tag = node.tagName.getText(source);
  const attrs = node.attributes.properties.filter(ts.isJsxAttribute);
  const names = new Set(attrs.map((attr) => attr.name.getText(source)));
  if (tag === "img" && !names.has("alt")) {
    findings.push(finding(file, lineOf(source, node), "IMG_MISSING_ALT", "medium", 50, "high",
      "Image is missing an alt attribute",
      "Add alt text, or alt=\"\" when the image is decorative.",
      ["The img element has no alt attribute."],
      ["This is an accessibility candidate. It is not a WCAG compliance result."]));
  }
  if ((tag === "input" || tag === "select" || tag === "textarea") && !names.has("aria-label") && !names.has("aria-labelledby") && !names.has("title") && !names.has("id") && !insideLabel(ancestors, source)) {
    findings.push(finding(file, lineOf(source, node), "CONTROL_MISSING_NAME", "medium", 50, "medium",
      `${tag} has no accessible name in this file`,
      "Associate a label, or add aria-label or aria-labelledby.",
      [`No aria-label, aria-labelledby, title, id, or wrapping label was found for this ${tag}.`],
      ["A label elsewhere in the page could still name this control. This is not a WCAG compliance result."]));
  }
  if (names.has("dangerouslySetInnerHTML")) {
    const attr = attrs.find((item) => item.name.getText(source) === "dangerouslySetInnerHTML");
    const text = attr?.initializer?.getText(source) ?? "";
    const sanitized = /sanitiz|DOMPurify|xss/i.test(text);
    findings.push(finding(file, lineOf(source, node), "DANGEROUS_HTML", sanitized ? "medium" : "high", sanitized ? 55 : 80, sanitized ? "medium" : "high",
      "HTML is inserted with dangerouslySetInnerHTML",
      "Sanitize untrusted HTML before rendering it, or render text instead.",
      [sanitized ? "The inserted value mentions a sanitizer, but the sanitizer call was not verified." : "The inserted value does not show a sanitizer call."],
      ["This finding is a source pattern. It does not prove the value is attacker-controlled."]));
  }
  if (tag === "a" && attributeValue(attrs, "target", source) === "_blank") {
    const rel = attributeValue(attrs, "rel", source) ?? "";
    if (!/\bnoopener\b|\bnoreferrer\b/.test(rel)) {
      findings.push(finding(file, lineOf(source, node), "BLANK_TARGET_WITHOUT_REL", "low", 30, "high",
        "Link opens a new tab without rel noopener or noreferrer",
        "Add rel=\"noopener noreferrer\" to links that use target=\"_blank\".",
        ["target=\"_blank\" is set and rel does not include noopener or noreferrer."],
        []));
    }
  }
  const href = attributeValue(attrs, "href", source);
  if (href && /^\s*javascript:/i.test(href)) {
    findings.push(finding(file, lineOf(source, node), "JAVASCRIPT_URL", "high", 75, "high",
      "Link uses a javascript: URL",
      "Use a button or a normal navigation URL instead of a javascript: link.",
      [`href is ${href}.`],
      []));
  }
}

function checkListKey(file: string, source: ts.SourceFile, node: ts.CallExpression, findings: FrontendFinding[]) {
  const callback = node.arguments[0];
  if (!callback || (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback))) return;
  const returned = returnedJsx(callback.body);
  if (!returned) return;
  const opening = ts.isJsxElement(returned) ? returned.openingElement : ts.isJsxSelfClosingElement(returned) ? returned : null;
  if (!opening) return;
  const hasKey = opening.attributes.properties.some((attr) => ts.isJsxAttribute(attr) && attr.name.getText(source) === "key");
  if (!hasKey) {
    findings.push(finding(file, lineOf(source, returned), "MISSING_LIST_KEY", "medium", 45, "medium",
      "List item rendered from map() has no key",
      "Give each item a stable key from the data, not the array index, when the list can change.",
      ["The JSX returned by map() has no key attribute."],
      ["A key on a parent element is not visible to this check."]));
  }
}

function checkComponentSize(file: string, source: ts.SourceFile, findings: FrontendFinding[]) {
  const visit = (node: ts.Node) => {
    const name = ts.isFunctionDeclaration(node) && node.name ? node.name.text : ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) ? node.name.text : null;
    if (name && /^[A-Z]/.test(name)) {
      const start = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      const end = source.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
      if (end - start + 1 >= 300) {
        findings.push(finding(file, start, "OVERSIZED_COMPONENT", "low", 25, "medium",
          `${name} is ${end - start + 1} lines long`,
          "Split rendering, data loading, and event handling into smaller components or hooks.",
          [`${name} spans lines ${start}-${end}.`],
          ["A long component is not automatically a defect. The threshold is 300 lines."]));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

function finding(file: string, line: number, type: string, severity: FrontendFinding["severity"], score: number, confidence: FrontendFinding["confidence"], message: string, suggestion: string, evidence: string[], caveats: string[]): FrontendFinding {
  return {
    schemaVersion: 1,
    fingerprint: findingFingerprint(type, file, String(line)),
    file,
    line,
    severity,
    score,
    type,
    message,
    suggestion,
    source: "code-graph",
    category: "code",
    confidence,
    evidence,
    caveats,
    analyzerId: "frontend-rules",
  };
}

function lineOf(source: ts.SourceFile, node: ts.Node) {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

function attributeValue(attrs: ts.JsxAttribute[], name: string, source: ts.SourceFile) {
  const attr = attrs.find((item) => item.name.getText(source) === name);
  if (!attr?.initializer) return attr ? "" : null;
  if (ts.isStringLiteral(attr.initializer)) return attr.initializer.text;
  return attr.initializer.getText(source);
}

function insideLabel(ancestors: ts.Node[], source: ts.SourceFile) {
  return ancestors.some((ancestor) => (ts.isJsxElement(ancestor) && ancestor.openingElement.tagName.getText(source) === "label") || (ts.isJsxOpeningElement(ancestor) && ancestor.tagName.getText(source) === "label"));
}

function returnedJsx(body: ts.ConciseBody): ts.JsxElement | ts.JsxSelfClosingElement | null {
  if (ts.isJsxElement(body) || ts.isJsxSelfClosingElement(body)) return body;
  if (ts.isParenthesizedExpression(body)) return returnedJsx(body.expression as ts.ConciseBody);
  if (ts.isBlock(body)) {
    const statement = body.statements.find(ts.isReturnStatement);
    if (statement?.expression) return returnedJsx(statement.expression as ts.ConciseBody);
  }
  return null;
}

function isAppServerFile(file: string) {
  return /(?:^|\/)(?:src\/)?app\//.test(file);
}

