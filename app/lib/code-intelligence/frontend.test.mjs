import assert from "node:assert/strict";
import test from "node:test";

import { analyzeFrontend } from "./frontend.ts";

test("reports missing alt text, unlabeled controls, and unsafe html insertion", () => {
  const findings = analyzeFrontend([{
    path: "src/Form.tsx",
    content: `export function Form() {\n  return (\n    <form>\n      <img src="/logo.png" />\n      <input name="email" />\n      <div dangerouslySetInnerHTML={{ __html: userHtml }} />\n      <a href="javascript:alert(1)" target="_blank">go</a>\n    </form>\n  );\n}\n`,
  }]);
  const types = findings.map((finding) => finding.type);
  assert.equal(types.includes("IMG_MISSING_ALT"), true);
  assert.equal(types.includes("CONTROL_MISSING_NAME"), true);
  assert.equal(types.includes("DANGEROUS_HTML"), true);
  assert.equal(types.includes("JAVASCRIPT_URL"), true);
  assert.equal(types.includes("BLANK_TARGET_WITHOUT_REL"), true);
  assert.equal(findings.every((finding) => finding.caveats.every((caveat) => !/WCAG compliant/i.test(caveat))), true);
});

test("accepts labeled controls and decorative images", () => {
  const findings = analyzeFrontend([{
    path: "src/Ok.tsx",
    content: `export function Ok() {\n  return (\n    <label>\n      Email\n      <input name="email" />\n      <img src="/spacer.gif" alt="" />\n    </label>\n  );\n}\n`,
  }]);
  assert.equal(findings.some((finding) => finding.type === "IMG_MISSING_ALT" || finding.type === "CONTROL_MISSING_NAME"), false);
});

test("flags conditional hooks, missing keys, and client imports of server modules", () => {
  const findings = analyzeFrontend([{
    path: "app/widget.tsx",
    content: `"use client";\nimport fs from "node:fs";\nimport { useState } from "react";\nexport function Widget({ items, ready }) {\n  if (ready) useState(0);\n  return <ul>{items.map((item) => <li>{item}</li>)}</ul>;\n}\n`,
  }]);
  const types = findings.map((finding) => finding.type);
  assert.equal(types.includes("HOOK_IN_CONDITION"), true);
  assert.equal(types.includes("MISSING_LIST_KEY"), true);
  assert.equal(types.includes("CLIENT_SERVER_IMPORT"), true);
});

test("flags browser APIs in an unmarked app router file", () => {
  const findings = analyzeFrontend([{
    path: "app/page.tsx",
    content: `export default function Page() {\n  return <p>{window.location.href}</p>;\n}\n`,
  }]);
  assert.equal(findings.some((finding) => finding.type === "BROWSER_API_IN_SERVER"), true);
});
