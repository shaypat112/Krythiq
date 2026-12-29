import path from "path";
import { NextResponse } from "next/server";

import { applySecurityRules } from "@/app/lib/scanner/apply-rules";
import { runFindingPipeline } from "@/app/lib/scan-core";
import { securityRuleRegistry } from "@/app/lib/scanner/rules/registry";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";

export const runtime = "nodejs";

const MAX_FILE_BYTES = 1024 * 1024;
const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ".ts": "TypeScript", ".tsx": "TypeScript", ".js": "JavaScript", ".jsx": "JavaScript",
  ".py": "Python", ".go": "Go", ".rs": "Rust", ".java": "Java", ".cs": "C#",
  ".php": "PHP", ".rb": "Ruby", ".sh": "Shell", ".yml": "YAML", ".yaml": "YAML",
  ".json": "JSON",
};

export async function POST(request: Request) {
  try {
    await requireVerifiedRequestAuth(request);
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Choose a file to scan." }, { status: 400 });
    if (file.size > MAX_FILE_BYTES) return NextResponse.json({ error: "Files must be 1 MB or smaller." }, { status: 413 });
    if (!/\.(?:tsx?|jsx?|py|go|rs|java|cs|php|rb|sh|ya?ml|json|txt|env)$/i.test(file.name) && !/^\.env(?:\.|$)/i.test(file.name)) {
      return NextResponse.json({ error: "Choose a supported source, config, or manifest file." }, { status: 400 });
    }
    const content = await file.text();
    if (content.includes("\u0000")) return NextResponse.json({ error: "Binary files are not supported." }, { status: 400 });
    if (!content.trim()) return NextResponse.json({ error: "This file is empty. Choose a file that contains code or configuration." }, { status: 400 });

    const lines = content.split("\n");
    const rawFindings = applySecurityRules([{ path: file.name, content }], { scanTier: "high" });
    const pipeline = runFindingPipeline({
      files: [{ path: file.name, content }],
      scope: "all",
      depth: "quick",
      discovered: 1,
      eligible: 1,
      findings: rawFindings,
      dependencyCoverage: { status: "skipped", manifestsFound: file.name === "package.json" ? 1 : 0, packagesQueried: 0, detail: "Single-file scans do not query live advisory databases." },
      advisoryFreshness: { source: "none", status: "not-applicable", checkedAt: null, detail: "Single-file scans do not query live advisory databases." },
    });
    const findings = pipeline.legacyFindings.map((finding, index) => ({ ...rawFindings[index], ...finding, source: rawFindings[index]?.source ?? "regex" }));
    const extension = path.extname(file.name).toLowerCase();
    const language = LANGUAGE_BY_EXTENSION[extension] ?? (extension.replace(".", "").toUpperCase() || "Text");
    const dependencyNames = file.name === "package.json" ? extractPackageDependencies(content) : [];
    const technologies = [language, ...dependencyNames.filter((name) => /next|react|tailwind|supabase|prisma|three|express|stripe/i.test(name))];

    return NextResponse.json({
      sourceType: "file",
      repoUrl: file.name,
      totalFindings: findings.length,
      findings,
      profile: {
        metadata: { description: `Local analysis of ${file.name}. The file was processed for this request only.`, defaultBranch: "local", visibility: "local", stars: 0, forks: 0, openIssues: 0, sizeKb: Math.ceil(file.size / 1024), pushedAt: null },
        metrics: { repositoryFiles: 1, scannedFiles: 1, scannedLines: lines.length, scannedBytes: file.size, directories: 0 },
        languages: [{ name: language, bytes: file.size, files: 1, lines: lines.length, percent: 100 }],
        fileTypes: [{ name: extension || "text", files: 1, lines: lines.length }],
        largestFiles: [{ path: file.name, bytes: file.size, lines: lines.length }],
        manifests: /^(package\.json|requirements\.txt|go\.mod|Cargo\.toml)$/i.test(file.name) ? [file.name] : [],
        technologies: [...new Set(technologies)].slice(0, 24),
        dependencies: dependencyNames.slice(0, 60),
      },
      systemDesign: { summary: "System-design scenarios require a repository scan.", disclaimer: "A single-file scan cannot establish repository architecture or production capacity.", scenarios: [] },
      intelligence: null,
      scanScope: "frontend",
      scanDepth: pipeline.depth,
      coverage: pipeline.coverage,
      scan: null,
      rulesetVersion: securityRuleRegistry.rulesetVersion,
    });
  } catch (error) {
    if (error instanceof RequestAuthError) return NextResponse.json({ error: "Unauthorized" }, { status: error.status });
    return NextResponse.json({ error: "Unable to scan file." }, { status: 500 });
  }
}

function extractPackageDependencies(content: string) {
  try {
    const manifest = JSON.parse(content) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    return Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
  } catch {
    return [];
  }
}
