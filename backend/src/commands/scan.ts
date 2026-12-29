import fs from "fs/promises";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import chalk from "chalk";
import ora from "ora";
import { glob } from "glob";

import { summarizeFindings as mistralSummarizeFindings } from "../lib/mistral";
import { completeWithProvider, labelAiText } from "../ai/complete.js";
import { resolveRequestedProvider } from "../ai/registry.js";
import { loadAiSettings } from "../ai/settings.js";
import { builtinRulePack, redactBuiltinSnippet } from "../lib/builtin-rules.js";
import { renderReport, exceedsThreshold, SEVERITY_SCORE, type Finding, type Severity, type ReportFormat } from "../lib/scan-report.js";
import { writeReport } from "../utils/report-file.js";
import { loadConfig } from "../config.js";
import { readRegularFile } from "../utils/read-file.js";
import { publishDashboardScan } from "../utils/dashboard.js";
import { depthCapabilities, readScanDepth, runFindingPipeline } from "../scan-core/index.js";
import { analyzeFileReachability, analyzeFrontend } from "../code-intelligence/index.js";

const execFileAsync = promisify(execFile);

interface ScanOptions {
  ci: boolean;
  ai?: boolean;
  aiModel?: string;
  provider?: string;
  model?: string;
  failOn: Severity;
  format: ReportFormat;
  ignore: string[];
  publish?: boolean;
  rules?: string;
  save?: boolean;
  output?: string;
  overwrite?: boolean;
  semgrep?: boolean;
  audit?: boolean;
  builtinRules?: boolean;
  depth?: string;
  offline?: boolean;
}

interface PatternCheck {
  pattern: RegExp;
  severity: Severity;
  type: string;
  message: string;
  suggestion?: string;
}

interface RulesFile {
  ignore?: string[];
  patterns?: Array<{
    pattern: string;
    flags?: string;
    severity: Severity;
    type: string;
    message: string;
    suggestion?: string;
  }>;
}

export async function scanCommand(
  scanPath: string = ".",
  options: ScanOptions
) {
  const { config, warnings } = await loadConfig();
  if (warnings.length) {
    for (const warning of warnings) {
      console.error(chalk.yellow(warning));
    }
  }

  const scanConfig = config.scan ?? {};
  const rulesPath =
    options.rules ||
    scanConfig.rules ||
    (await defaultRulesPath(process.cwd()));
  const rules = await loadRules(rulesPath);
  for (const warning of rules.warnings) {
    console.error(chalk.yellow(warning));
  }

  const resolved = path.resolve(process.cwd(), scanPath);

  const stat = await fs.stat(resolved).catch(() => null);
  if (!stat?.isDirectory()) {
    console.error(chalk.red(`Error: scan path is not a directory: ${scanPath}`));
    process.exitCode = 2;
    return;
  }

  if (options.format === "text") {
    console.log(`\n${chalk.bold("krythiq")} ${chalk.dim("scan")}\n`);
  }

  const ignore = [
    "node_modules/**",
    ".git/**",
    ".next/**",
    "dist/**",
    "build/**",
    "**/*.min.js",
    ...(scanConfig.ignore ?? []),
    ...(rules.ignore ?? []),
    ...(options.ignore ?? [])
  ];

  const offline = options.offline === true;
  const scanDepth = readScanDepth(options.depth) ?? "standard";
  const savedAi = loadAiSettings();
  const requestedProvider = resolveRequestedProvider(options.provider) ?? (options.ai ? savedAi.provider : undefined);
  const localProvider = requestedProvider && requestedProvider !== "hosted" && requestedProvider !== "none" ? requestedProvider : undefined;
  const aiEnabled =
    options.ai !== false &&
    requestedProvider !== "none" &&
    ((!offline && (options.ai || scanConfig.ai || process.env.KRYTHIQ_SCAN_AI === "true")) ||
      (Boolean(options.ai) && localProvider === "ollama"));
  const aiModel =
    options.model ||
    options.aiModel ||
    savedAi.model ||
    scanConfig.aiModel ||
    process.env.KRYTHIQ_SCAN_AI_MODEL ||
    "mistral-large-latest";

  const publishEnabled =
    !offline && (
    options.publish ||
    scanConfig.publish ||
    process.env.KRYTHIQ_PUBLISH === "true");

  const files = await discoverFiles(resolved, ignore);

  const rulesScan = await scanFiles(resolved, files, {
    ...options,
    aiModel,
    extraPatterns: rules.patterns,
    applyBuiltinRules: options.builtinRules !== false,
  });
  const rulesFindings = rulesScan.findings;
  const engineResult = await runSecurityEngines(resolved, { ...options, semgrep: offline ? false : options.semgrep, audit: offline ? false : options.audit }, ignore);
  for (const warning of engineResult.warnings) console.error(chalk.yellow(warning));
  const capabilities = depthCapabilities(scanDepth);
  const intelligence = capabilities.moduleGraph
    ? analyzeFileReachability(await loadIntelligenceSources(resolved, rulesScan.sources), {
        coverageComplete: rulesScan.skipped === 0,
        cloneDepth: capabilities.cloneFamilies ? "deep" : "standard",
        includeArchitecture: capabilities.architecture || scanDepth !== "quick",
        includeComplexity: capabilities.complexity,
      })
    : null;
  const frontendFindings = capabilities.frontendRules
    ? analyzeFrontend(await loadIntelligenceSources(resolved, rulesScan.sources)).map((finding) => ({
        file: path.relative(process.cwd(), path.join(resolved, finding.file)) || finding.file,
        line: finding.line,
        severity: finding.severity,
        score: finding.score,
        type: finding.type,
        message: finding.message,
        suggestion: finding.suggestion,
        snippet: finding.evidence[0],
        source: "code-graph" as const,
      }))
    : [];
  const intelligenceFindings = (intelligence?.findings ?? []).map((finding) => ({
    file: path.relative(process.cwd(), path.join(resolved, finding.file)) || finding.file,
    line: finding.line,
    severity: finding.severity,
    score: finding.score,
    type: finding.type,
    message: finding.message,
    suggestion: finding.suggestion,
    snippet: finding.evidence?.[0],
    source: "code-graph" as const,
  }));
  const findings = [...rulesFindings, ...engineResult.findings, ...intelligenceFindings, ...frontendFindings];

  const customRulesLoaded = (rules.patterns?.length ?? 0) > 0;
  const analyzersRun = [
    ...(options.builtinRules === false ? [] : ["security-rules"]),
    ...(customRulesLoaded ? ["custom-rules"] : []),
    ...(engineResult.semgrepRan ? ["semgrep"] : []),
    ...(engineResult.auditRan ? ["npm-audit"] : []),
    ...(intelligence ? ["module-graph", "unused-candidates", "structural-duplicates"] : []),
    ...(intelligence && capabilities.cloneFamilies ? ["clone-families", "near-duplicates"] : []),
    ...(intelligence && (capabilities.architecture || scanDepth !== "quick") ? ["architecture"] : []),
    ...(intelligence && capabilities.complexity ? ["complexity"] : []),
    ...(capabilities.frontendRules ? ["frontend-rules"] : []),
  ];
  const analyzersSkipped = [
    ...(options.builtinRules === false ? [{ analyzerId: "security-rules", reason: "Built-in rules were disabled." }] : []),
    ...(customRulesLoaded ? [] : [{ analyzerId: "custom-rules", reason: "No custom rules were loaded." }]),
    ...(engineResult.semgrepRan ? [] : [{ analyzerId: "semgrep", reason: offline ? "Offline mode skipped Semgrep." : options.semgrep === false ? "Semgrep was disabled." : "Semgrep did not complete." }]),
    ...(engineResult.auditRan ? [] : [{ analyzerId: "npm-audit", reason: offline ? "Offline mode skipped npm audit." : options.audit === false ? "npm audit was disabled." : "npm audit did not complete." }]),
    ...(intelligence ? [] : [{ analyzerId: "module-graph", reason: "Module graph analysis is reserved for standard and deep scans." }]),
    ...(capabilities.complexity ? [] : [{ analyzerId: "complexity", reason: "Complexity analysis is reserved for deep scans." }]),
    ...(capabilities.cloneFamilies ? [] : [{ analyzerId: "clone-families", reason: "Clone-family grouping is reserved for deep scans." }]),
    ...(capabilities.frontendRules ? [] : [{ analyzerId: "frontend-rules", reason: "Frontend rules are reserved for standard and deep scans." }]),
  ];
  const pipeline = runFindingPipeline({
    files: files.map((file) => ({ path: file, content: "" })),
    scope: "all",
    depth: scanDepth,
    discovered: files.length,
    eligible: files.length,
    read: files.length - rulesScan.skipped,
    parsed: files.length - rulesScan.skipped,
    failedReads: rulesScan.skipped,
    analyzersRun,
    analyzersSkipped,
    findings: findings.map((finding) => ({ ...finding, line: finding.line })),
    dependencyCoverage: {
      status: engineResult.auditRan ? "checked" : offline || options.audit === false ? "offline" : "unavailable",
      manifestsFound: 0,
      packagesQueried: 0,
      detail: engineResult.auditRan ? "npm audit completed." : offline ? "Offline mode skipped npm audit and live advisory lookup." : "npm audit did not complete; dependency results are incomplete.",
    },
    advisoryFreshness: {
      source: engineResult.auditRan ? "npm-audit" : "none",
      status: engineResult.auditRan ? "fresh" : offline || options.audit === false ? "offline" : "unavailable",
      checkedAt: engineResult.auditRan ? new Date().toISOString() : null,
      detail: engineResult.auditRan ? "npm audit completed." : "Advisory lookup did not complete.",
    },
  });
  const originalByKey = new Map(findings.map((finding) => [`${finding.file}:${finding.line}:${finding.type}`, finding]));
  const deduped = dedupe(pipeline.legacyFindings.map((finding) => {
    const original = originalByKey.get(`${finding.file}:${finding.line}:${finding.type}`);
    return {
      file: finding.file,
      line: finding.line,
      severity: finding.severity,
      score: finding.score,
      type: finding.type,
      message: finding.message,
      snippet: finding.snippet ?? original?.snippet,
      suggestion: finding.suggestion ?? original?.suggestion,
      source: original?.source ?? "builtin-rules",
    };
  }));
  let aiSummary: string | null = null;
  if (aiEnabled && deduped.length > 0) {
    if (localProvider) {
      try {
        const result = await completeWithProvider({
          provider: localProvider,
          model: options.model || savedAi.model || (localProvider === "mistral" ? aiModel : undefined),
          prompt: `Summarize these deterministic scan findings in 2-5 sentences. Do not invent files or vulnerabilities.\n${JSON.stringify(deduped.slice(0, 50).map((finding) => ({ file: finding.file, line: finding.line, severity: finding.severity, type: finding.type, message: finding.message, snippet: finding.snippet ?? null })))}`,
          maxTokens: 300,
        });
        aiSummary = labelAiText(result.provider, result.model, result.text);
      } catch (error) {
        console.error(`AI summary unavailable: ${error instanceof Error ? error.message : String(error)}`);
      }
    } else if (!offline) {
      const summary = await mistralSummarizeFindings(deduped, aiModel);
      aiSummary = summary ? labelAiText("mistral", aiModel, summary) : null;
    }
  }

  const output = renderReport(deduped, options.format, aiSummary, pipeline.coverage);
  if (options.output) {
    try {
      await writeReport(options.output, output, options.overwrite);
      console.error(`Report saved to ${options.output}`);
    } catch (error) {
      console.error(`Unable to save report: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 2;
      return;
    }
  }
  process.stdout.write(output);

  if (options.save && !offline) {
    const repo = await inferRepoSlug(resolved);
    const summary = summarizeFindings(deduped);
    try {
      await publishDashboardScan({ repository: repo, severity: summary.severity, score: summary.avgScore, findings: deduped });
      console.error(`${chalk.green("✓")} Saved to Krythiq Dashboard\n`);
    } catch (error) {
      console.error(chalk.yellow(`Scan was not saved: ${error instanceof Error ? error.message : "upload failed"}\n`));
    }
  }

  if (publishEnabled) {
    await publishScanSummary(deduped, { repoOverride: await inferRepoSlug(resolved) });
  }

  if (options.ci && exceedsThreshold(deduped, options.failOn)) process.exitCode = 1;
}

async function discoverFiles(root: string, ignore: string[]) {
  const spinner = ora("Discovering files").start();

  const globOptions = {
    cwd: root,
    ignore,
    absolute: true,
    nodir: true,
    follow: false
  };
  const files = [...new Set([
    ...await glob("**/*.{ts,tsx,js,jsx,py,go,rs,java,cs,php}", globOptions),
    ...await glob("**/*.{yml,yaml}", { ...globOptions, dot: true }),
  ])];

  spinner.succeed(`Found ${chalk.cyan(files.length)} files`);

  return files;
}

async function scanFiles(
  root: string,
  files: string[],
  options: ScanOptions & { extraPatterns?: PatternCheck[]; applyBuiltinRules?: boolean }
) {
  const spinner = ora("Scanning").start();

  const findings: Finding[] = [];
  const sources: Array<{ path: string; content: string }> = [];
  const checks = options.extraPatterns ?? [];
  const builtinRules = options.applyBuiltinRules === false ? [] : builtinRulePack.rules;

  let index = 0;
  let skipped = 0;
  const canonicalRoot = await fs.realpath(root);

  for (const file of files) {
    index++;

    spinner.text = `Scanning ${index}/${files.length}`;

    let content: string;

    try {
      const relative = path.relative(canonicalRoot, await fs.realpath(file));
      if (!(await fs.lstat(file)).isFile() || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        skipped++;
        continue;
      }
      content = (await readRegularFile(file, 2 * 1024 * 1024, true)).toString("utf8");
    } catch {
      skipped++;
      continue;
    }

    sources.push({ path: path.relative(root, file).split(path.sep).join("/"), content });
    const lines = content.split("\n");
    const relativeFile = path.relative(process.cwd(), file);
    const fileFindingsStart = findings.length;
    const secretLines = new Set<number>();

    for (const rule of builtinRules) {
      const matches = content.matchAll(rule.pattern);

      for (const match of matches) {
        const line = content.slice(0, match.index ?? 0).split("\n").length;
        const sourceLine = lines[line - 1]?.trim() ?? "";
        if (rule.validator && !rule.validator(match, sourceLine)) continue;
        if (rule.category === "secrets") {
          const spanned = Math.max(1, match[0].split("\n").length);
          for (let offset = 0; offset < spanned; offset++) secretLines.add(line + offset);
        }

        findings.push({
          file: relativeFile,
          line,
          severity: rule.severity,
          score: rule.score,
          type: rule.id,
          message: rule.message,
          snippet: redactBuiltinSnippet(rule.category, sourceLine),
          suggestion: rule.suggestion,
          source: "builtin-rules",
        });
      }
    }

    for (const check of checks) {
      const matches = content.matchAll(check.pattern);

      for (const match of matches) {
        const line = content.slice(0, match.index).split("\n").length;

        findings.push({
          file: relativeFile,
          line,
          severity: check.severity,
          score: SEVERITY_SCORE[check.severity],
          type: check.type,
          message: check.message,
          snippet: lines[line - 1]?.trim(),
          suggestion: check.suggestion,
          source: "rules"
        });
      }
    }

    for (let findingIndex = fileFindingsStart; findingIndex < findings.length; findingIndex++) {
      if (secretLines.has(findings[findingIndex].line) && findings[findingIndex].snippet) {
        findings[findingIndex].snippet = "[redacted]";
      }
    }

  }

  spinner.succeed(`Scanned ${files.length - skipped} files`);
  if (skipped) console.error(`Local rules skipped ${skipped} unreadable, linked, or oversized file(s).`);

  return { findings, skipped, sources };
}

async function loadIntelligenceSources(root: string, sources: Array<{ path: string; content: string }>) {
  const extras = ["package.json", "tsconfig.json", "jsconfig.json"];
  const loaded = [...sources];
  for (const name of extras) {
    if (loaded.some((file) => file.path === name)) continue;
    try {
      const content = (await readRegularFile(path.join(root, name), 1024 * 1024, true)).toString("utf8");
      loaded.push({ path: name, content });
    } catch {
      // Manifests are optional. Graph analysis still runs on the source files that were read.
    }
  }
  return loaded;
}

async function runSecurityEngines(root: string, options: ScanOptions, ignore: string[]): Promise<{ findings: Finding[]; warnings: string[]; semgrepRan: boolean; auditRan: boolean }> {
  const [semgrep, npmAudit] = await Promise.all([options.semgrep === false ? { findings: [], warnings: [], ran: false } : runSemgrep(root, ignore), options.audit === false ? { findings: [], warnings: [], ran: false } : runNpmAudit(root)]);
  return { findings: [...semgrep.findings, ...npmAudit.findings], warnings: [...semgrep.warnings, ...npmAudit.warnings], semgrepRan: semgrep.ran, auditRan: npmAudit.ran };
}

async function runSemgrep(root: string, ignore: string[]): Promise<{ findings: Finding[]; warnings: string[]; ran: boolean }> {
  try {
    const { stdout } = await execFileAsync("semgrep", ["scan", "--config", "auto", "--json", "--quiet", "--metrics", "off", ...ignore.map(pattern => `--exclude=${pattern}`), "."], { cwd: root, maxBuffer: 20 * 1024 * 1024, timeout: 120_000 });
    return parseSemgrep(stdout, root);
  } catch (error) {
    const output = typeof error === "object" && error && "stdout" in error ? String((error as { stdout?: unknown }).stdout ?? "") : "";
    if (output) return parseSemgrep(output, root);
    return { findings: [], warnings: ["Semgrep is unavailable; built-in Krythiq rules still ran. Install Semgrep for extra coverage."], ran: false };
  }
}

function parseSemgrep(output: string, root: string): { findings: Finding[]; warnings: string[]; ran: boolean } {
  try {
    const payload = JSON.parse(output) as { errors?: unknown[]; results?: Array<{ check_id?: string; path?: string; start?: { line?: number }; extra?: { severity?: string; message?: string; lines?: string; metadata?: { confidence?: string; remediation?: string } } }> };
    if (!Array.isArray(payload.results)) return { findings: [], warnings: ["Semgrep did not return scan results; code checks were incomplete."], ran: false };
    const findings = payload.results.map((result): Finding => {
      const severity = normalizeSeverity(result.extra?.severity);
      return { file: path.relative(process.cwd(), path.resolve(root, result.path ?? ".")), line: result.start?.line ?? 1, severity, score: SEVERITY_SCORE[severity], type: result.check_id ?? "SEMGREP", message: result.extra?.message ?? "Semgrep finding", snippet: result.extra?.lines?.trim(), suggestion: result.extra?.metadata?.remediation, source: "semgrep" };
    });
    return { findings, warnings: payload.errors?.length ? ["Semgrep reported scan errors; some code checks may be incomplete."] : [], ran: true };
  } catch { return { findings: [], warnings: ["Semgrep returned unreadable output; no Semgrep findings were accepted."], ran: false }; }
}

async function runNpmAudit(root: string): Promise<{ findings: Finding[]; warnings: string[]; ran: boolean }> {
  if (!(await exists(path.join(root, "package-lock.json")))) return { findings: [], warnings: [], ran: false };
  try {
    const { stdout } = await execFileAsync("npm", ["audit", "--json", "--omit=dev"], { cwd: root, maxBuffer: 20 * 1024 * 1024, timeout: 120_000 });
    return parseNpmAudit(stdout);
  } catch (error) {
    const output = typeof error === "object" && error && "stdout" in error ? String((error as { stdout?: unknown }).stdout ?? "") : "";
    if (output) return parseNpmAudit(output);
    return { findings: [], warnings: ["npm audit could not run; dependency vulnerability checks were skipped."], ran: false };
  }
}

function parseNpmAudit(output: string): { findings: Finding[]; warnings: string[]; ran: boolean } {
  try {
    const payload = JSON.parse(output) as { error?: unknown; vulnerabilities?: Record<string, { severity?: string; via?: Array<{ title?: string; url?: string }> }> };
    if (payload.error || !payload.vulnerabilities) return { findings: [], warnings: ["npm audit did not return vulnerability results; dependency checks were incomplete."], ran: false };
    const findings = Object.entries(payload.vulnerabilities).map(([name, vulnerability]): Finding => {
      const severity = normalizeSeverity(vulnerability.severity);
      const advisory = vulnerability.via?.find((item) => typeof item === "object");
      return { file: "package-lock.json", line: 1, severity, score: SEVERITY_SCORE[severity], type: `NPM_AUDIT_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`, message: advisory?.title ?? `npm audit reported a vulnerability in ${name}`, suggestion: advisory?.url, source: "npm-audit" };
    });
    return { findings, warnings: [], ran: true };
  } catch { return { findings: [], warnings: ["npm audit returned unreadable output; no dependency findings were accepted."], ran: false }; }
}

function normalizeSeverity(value?: string): Severity {
  switch (value?.toLowerCase()) {
    case "critical": return "critical";
    case "high": case "error": return "high";
    case "low": case "info": return "low";
    default: return "medium";
  }
}

async function defaultRulesPath(cwd: string): Promise<string | undefined> {
  const p = path.join(cwd, ".krythiq", "rules.json");
  return (await exists(p)) ? p : undefined;
}

async function loadRules(rulesPath?: string) {
  const warnings: string[] = [];
  if (!rulesPath) {
    return { patterns: [] as PatternCheck[], ignore: [] as string[], warnings };
  }

  const absolute = path.isAbsolute(rulesPath)
    ? rulesPath
    : path.join(process.cwd(), rulesPath);

  if (!(await exists(absolute))) {
    warnings.push(`Rules file not found: ${rulesPath}`);
    return { patterns: [] as PatternCheck[], ignore: [] as string[], warnings };
  }

  try {
    const raw = (await readRegularFile(absolute, 1024 * 1024)).toString("utf8");
    const data = JSON.parse(raw) as RulesFile;
    const patterns: PatternCheck[] = [];

    for (const rule of data.patterns ?? []) {
      if (typeof rule.pattern !== "string" || !rule.pattern || !Object.prototype.hasOwnProperty.call(SEVERITY_SCORE, rule.severity) || typeof rule.type !== "string" || !rule.type || typeof rule.message !== "string" || !rule.message) {
        warnings.push(`Invalid rule in ${rulesPath} — invalid pattern, severity, type, or message.`);
        continue;
      }
      try {
        patterns.push({
          pattern: new RegExp(
            rule.pattern,
            rule.flags?.includes("g") ? rule.flags : `${rule.flags ?? ""}g`,
          ),
          severity: rule.severity,
          type: rule.type,
          message: rule.message,
          suggestion: rule.suggestion,
        });
      } catch {
        warnings.push(`Invalid regex in ${rulesPath}: ${rule.pattern}`);
      }
    }

    return {
      patterns,
      ignore: Array.isArray(data.ignore) ? data.ignore.filter(item => typeof item === "string") : [],
      warnings,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    warnings.push(`Failed to parse ${rulesPath}: ${message}`);
    return { patterns: [] as PatternCheck[], ignore: [] as string[], warnings };
  }
}

function dedupe(findings: Finding[]) {
  const map = new Map<string, Finding>();

  for (const f of findings) {
    const key = `${f.file}:${f.line}:${f.type}`;
    if (!map.has(key)) map.set(key, f);
  }

  return [...map.values()].sort(
    (a, b) => SEVERITY_SCORE[b.severity] - SEVERITY_SCORE[a.severity]
  );
}

async function publishScanSummary(
  findings: Finding[],
  options?: { repoOverride?: string }
) {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
  const accessToken = process.env.SUPABASE_ACCESS_TOKEN;

  if (!supabaseUrl || !supabaseAnonKey || !accessToken) {
    console.error(
      chalk.yellow(
        "\nPublish skipped: SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_ACCESS_TOKEN are required.\n"
      )
    );
    return;
  }

  const repo = options?.repoOverride || (await inferRepoSlug(process.cwd()));
  const { total, severity, avgScore } = summarizeFindings(findings);
  const userId = decodeUserId(accessToken);

  const payload: Record<string, unknown> = {
    repo,
    created_at: new Date().toISOString(),
    severity,
    issues: total,
    score: avgScore,
    findings: { list: findings },
  };

  if (userId) payload.user_id = userId;

  const spinner = ora("Publishing scan summary...").start();

  try {
    const url = new URL(supabaseUrl);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) throw new Error("Supabase URL must use HTTPS or local HTTP.");
    const res = await fetch(new URL("/rest/v1/scan_history", url), {
      redirect: "error",
      method: "POST",
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      spinner.fail(`Publish failed: HTTP ${res.status}`);
      return;
    }

    spinner.succeed("Published scan summary");
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    spinner.fail(`Publish failed: ${message}`);
  }
}

function summarizeFindings(findings: Finding[]) {
  const total = findings.length;
  const maxScore = findings.reduce((max, item) => Math.max(max, item.score), 0);
  const severity =
    findings.find((item) => item.score === maxScore)?.severity ?? "low";
  const avgScore =
    total > 0
      ? Math.round(findings.reduce((sum, item) => sum + item.score, 0) / total)
      : 0;
  return { total, severity, avgScore };
}

function decodeUserId(token: string): string | null {
  try {
    const [, payload] = token.split(".");
    if (!payload) return null;
    const json = Buffer.from(payload, "base64url").toString("utf8");
    const data = JSON.parse(json) as { sub?: string; user_id?: string };
    return data.sub ?? data.user_id ?? null;
  } catch {
    return null;
  }
}

async function inferRepoSlug(cwd: string): Promise<string> {
  const gitConfigPath = path.join(cwd, ".git", "config");
  if (await exists(gitConfigPath)) {
    try {
      const content = await fs.readFile(gitConfigPath, "utf8");
      const match = content.match(/\[remote "origin"\][^[]*?url = (.+)/);
      if (match?.[1]) {
        const url = match[1].trim();
        const slug = parseRepoSlug(url);
        if (slug) return slug;
      }
    } catch {
      // ignore parsing errors
    }
  }
  return path.basename(cwd);
}

function parseRepoSlug(remoteUrl: string): string | null {
  if (remoteUrl.startsWith("git@")) {
    const match = remoteUrl.match(/:(.+?)(\.git)?$/);
    return match?.[1] ?? null;
  }

  try {
    const url = new URL(remoteUrl);
    const slug = url.pathname.replace(/^\/+/, "").replace(/\.git$/, "");
    return slug || null;
  } catch {
    return null;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}
