import path from "path";
import { createHash } from "node:crypto";
import { canRetryGitHubPublicly, GitHubReadError, readGitHub } from "@/app/lib/server/github-read";
import { logServerError } from "@/app/lib/server/logger";
import { applySecurityRules } from "@/app/lib/scanner/apply-rules";
import { scannerPolicy } from "@/app/lib/scanner/rules/registry";
import { scanLevelConfig, type ScanTier } from "@/app/lib/scanner/scan-levels";
import type { ScanScope } from "@/app/lib/ai-settings";
import type { SemanticSimilarityAssessment } from "@/app/lib/code-intelligence";
import { analyzeFileReachability, analyzeFrontend, detectEngineeringResidue, findingFingerprint, toPersistedCodeGraphReport, type PersistedCodeGraphReport } from "@/app/lib/code-intelligence";
import { analyzersForDepth, depthCapabilities, readScanDepth, runFindingPipeline, type CoverageReport, type ScanDepth } from "@/app/lib/scan-core";

type Severity = "low" | "medium" | "high" | "critical";

export type ScanOptions = {
  fix?: boolean;
  ci?: boolean;
  ai?: boolean;
  aiModel?: string;
  format?: "text" | "json" | "markdown";
  ignore?: string[];
  scanTier?: ScanTier;
  scanScope?: ScanScope;
  scanDepth?: ScanDepth;
  offline?: boolean;
  baseRef?: string;
};

export type Finding = {
  schemaVersion?: number;
  fingerprint?: string;
  file: string;
  line: number;
  severity: Severity;
  score: number;
  type: string;
  symbol?: string;
  message: string;
  snippet?: string;
  suggestion?: string;
  source: "regex" | "ai" | "code-graph";
  category?: "code" | "secrets";
  confidence?: "high" | "medium" | "low";
  advisoryId?: string;
  technicalDetails?: string;
  evidence?: string[];
  caveats?: string[];
  suggestedAction?: string;
  autoFixSafe?: boolean;
  changeStatus?: "new" | "existing" | "not-compared";
  relatedLocations?: Array<{ file: string; symbol: string; line: number }>;
  relatedFindingFingerprints?: string[];
  ruleId?: string;
  title?: string;
  summary?: string;
  startLine?: number;
  endLine?: number;
  affectedSymbol?: string;
  recommendation?: string;
  analyzerId?: string;
  deterministic?: boolean;
  remediationEffort?: "low" | "medium" | "high";
  contributingAnalyzers?: Array<{ analyzerId: string; ruleId: string; evidence: Array<{ kind: string; detail: string; file?: string; startLine?: number; endLine?: number }> }>;
  semanticReview?: SemanticSimilarityAssessment;
  runtimeEvidence?: {
    status: "observed" | "not-observed" | "no-data";
    executedLines: number;
    totalLines: number;
    invocations: number | null;
    source: "coverage-upload";
    revision: string;
  };
};

export type RepositoryProfile = {
  metadata: {
    description: string | null;
    defaultBranch: string;
    visibility: string;
    stars: number;
    forks: number;
    openIssues: number;
    sizeKb: number;
    pushedAt: string | null;
  };
  metrics: {
    repositoryFiles: number;
    scannedFiles: number;
    scannedLines: number;
    scannedBytes: number;
    directories: number;
  };
  languages: Array<{ name: string; bytes: number; files: number; lines: number; percent: number }>;
  fileTypes: Array<{ name: string; files: number; lines: number }>;
  largestFiles: Array<{ path: string; bytes: number; lines: number }>;
  manifests: string[];
  technologies: string[];
  dependencies: string[];
};

type SystemDesignScenario = {
  id: "traffic-spike" | "data-growth" | "dependency-failure" | "multi-region" | "cost-pressure";
  title: string;
  status: "ready" | "watch" | "risk" | "unknown";
  confidence: "low" | "medium";
  reflection: string;
  evidence: string[];
  nextStep: string;
};

export type SystemDesignAssessment = {
  summary: string;
  disclaimer: string;
  scenarios: SystemDesignScenario[];
};

type ScanStage =
  | "validating"
  | "cloning"
  | "detecting"
  | "dependencies"
  | "reading"
  | "analyzing"
  | "recommendations";

export type ScanProgress = (stage: ScanStage, detail: string) => void;

function isValidGitHubUrl(repoUrl: string) {
  const pattern = /^https:\/\/github\.com\/[\w-]+\/[\w.-]+\/?$/;
  if (typeof repoUrl !== "string" || !pattern.test(repoUrl.trim())) return false;
  const repoName = extractRepoName(repoUrl);
  const [owner, repo] = repoName.split("/");
  return Boolean(owner && repo && owner !== "." && owner !== ".." && repo !== "." && repo !== "..");
}

function extractRepoName(repoUrl: string) {
  const trimmed = repoUrl.trim().replace(/\/$/, "").replace(/\.git$/, "");
  const parts = trimmed.split("/");
  return parts.slice(-2).join("/");
}

type RepositoryFile = { path: string; content: string };

const frontendFilePattern =
  /\.(?:tsx|jsx|vue|svelte|astro|css|scss|sass|less|html)$/i;
const backendPathPattern =
  /(^|\/)(?:api|server|backend|database|db|prisma|supabase|routes?|controllers?|services?)(\/|$)/i;

function shouldIncludeInScope(filePath: string, scope: ScanScope) {
  if (scope === "all") return true;
  const normalized = filePath.replaceAll("\\", "/");
  const isFrontend =
    frontendFilePattern.test(normalized) &&
    !backendPathPattern.test(normalized) &&
    !/(^|\/)(?:route|middleware|proxy)\.[jt]sx?$/i.test(normalized);
  return scope === "frontend" ? isFrontend : !isFrontend;
}

function dependencyQueries(files: RepositoryFile[]) {
  const queries: Array<{ package: { name: string; ecosystem: string }; version: string; file: string }> = [];
  const lock = files.find((file) => file.path === "package-lock.json");
  if (lock) {
    try {
      const parsed = JSON.parse(lock.content) as { packages?: Record<string, { name?: string; version?: string }> };
      for (const [location, value] of Object.entries(parsed.packages ?? {})) {
        const name = value.name ?? location.match(/node_modules\/(.+)$/)?.[1];
        if (name && value.version) queries.push({ package: { name, ecosystem: "npm" }, version: value.version, file: lock.path });
      }
    } catch { /* malformed lockfiles are reported by other checks */ }
  }
  const requirements = files.find((file) => file.path === "requirements.txt");
  for (const line of requirements?.content.split("\n") ?? []) {
    const match = line.trim().match(/^([A-Za-z0-9_.-]+)==([A-Za-z0-9_.+-]+)$/);
    if (match) queries.push({ package: { name: match[1], ecosystem: "PyPI" }, version: match[2], file: requirements!.path });
  }
  const goMod = files.find((file) => file.path === "go.mod");
  for (const line of goMod?.content.split("\n") ?? []) {
    const match = line.trim().match(/^(\S+)\s+v([0-9][^\s]*)$/);
    if (match) queries.push({ package: { name: match[1], ecosystem: "Go" }, version: match[2], file: goMod!.path });
  }
  return queries.slice(0, 200);
}

async function scanKnownDependencies(files: RepositoryFile[], onProgress?: ScanProgress, offline = false): Promise<{
  findings: Finding[];
  status: "checked" | "skipped" | "unavailable" | "offline";
  packagesQueried: number;
  manifestsFound: number;
}> {
  const queries = dependencyQueries(files);
  const manifestsFound = files.filter((file) => /(?:^|\/)(?:package-lock\.json|requirements\.txt|go\.mod)$/.test(file.path)).length;
  if (offline) {
    onProgress?.("dependencies", "Offline mode skipped live OSV advisory lookup.");
    return { findings: [], status: "offline", packagesQueried: 0, manifestsFound };
  }
  onProgress?.("dependencies", queries.length ? `Checking ${queries.length} pinned package versions against OSV.` : "No supported pinned dependency versions were found.");
  if (!queries.length) return { findings: [], status: "skipped", packagesQueried: 0, manifestsFound };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch("https://api.osv.dev/v1/querybatch", {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ queries: queries.map(({ package: pkg, version }) => ({ package: pkg, version })) }),
    });
    if (!response.ok) {
      onProgress?.("dependencies", "OSV dependency data was unavailable; continuing with repository checks.");
      return { findings: [], status: "unavailable", packagesQueried: queries.length, manifestsFound };
    }
    const payload = await response.json() as { results?: Array<{ vulns?: Array<{ id: string; summary?: string }> }> };
    return {
      findings: (payload.results ?? []).flatMap((result, index) => (result.vulns ?? []).slice(0, 10).map((vulnerability) => ({
        file: queries[index]?.file ?? "dependency manifest",
        line: 1,
        severity: "high" as const,
        score: 75,
        type: "DEPENDENCY_VULNERABILITY",
        message: vulnerability.summary ?? `Known vulnerability in ${queries[index]?.package.name}`,
        suggestion: `Upgrade ${queries[index]?.package.name} from ${queries[index]?.version} to a patched release after reviewing the advisory.`,
        source: "regex" as const,
        category: "code" as const,
        confidence: "high" as const,
        advisoryId: vulnerability.id,
        technicalDetails: `OSV reports ${vulnerability.id} for ${queries[index]?.package.name}@${queries[index]?.version}.`,
      }))),
      status: "checked",
      packagesQueried: queries.length,
      manifestsFound,
    };
  } catch {
    onProgress?.("dependencies", "OSV dependency data was unavailable; continuing with repository checks.");
    return { findings: [], status: "unavailable", packagesQueried: queries.length, manifestsFound };
  } finally {
    clearTimeout(timeout);
  }
}

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ".ts": "TypeScript", ".tsx": "TypeScript", ".js": "JavaScript", ".jsx": "JavaScript",
  ".py": "Python", ".go": "Go", ".rs": "Rust", ".java": "Java", ".cs": "C#", ".php": "PHP",
};

function buildRepositoryProfile(input: {
  repository: {
    description: string | null;
    default_branch: string;
    visibility?: string;
    private: boolean;
    stargazers_count: number;
    forks_count: number;
    open_issues_count: number;
    size: number;
    pushed_at: string | null;
  };
  tree: Array<{ path: string; type: string; size?: number }>;
  files: RepositoryFile[];
  manifests: string[];
  languageBytes: Record<string, number>;
}): RepositoryProfile {
  const languageStats = new Map<string, { files: number; lines: number }>();
  const fileTypeStats = new Map<string, { files: number; lines: number }>();
  const largestFiles: RepositoryProfile["largestFiles"] = [];
  let scannedLines = 0;
  let scannedBytes = 0;

  for (const file of input.files) {
    const extension = path.extname(file.path).toLowerCase() || "other";
    const language = LANGUAGE_BY_EXTENSION[extension] ?? extension.replace(".", "").toUpperCase();
    const lines = file.content ? file.content.split("\n").length : 0;
    const bytes = Buffer.byteLength(file.content, "utf8");
    scannedLines += lines;
    scannedBytes += bytes;
    const languageEntry = languageStats.get(language) ?? { files: 0, lines: 0 };
    languageEntry.files += 1;
    languageEntry.lines += lines;
    languageStats.set(language, languageEntry);
    const typeEntry = fileTypeStats.get(extension) ?? { files: 0, lines: 0 };
    typeEntry.files += 1;
    typeEntry.lines += lines;
    fileTypeStats.set(extension, typeEntry);
    largestFiles.push({ path: file.path, bytes, lines });
  }

  const totalLanguageBytes = Object.values(input.languageBytes).reduce((sum, bytes) => sum + bytes, 0);
  const languageNames = new Set([...Object.keys(input.languageBytes), ...languageStats.keys()]);
  const languages = [...languageNames].map((name) => ({
    name,
    bytes: input.languageBytes[name] ?? 0,
    files: languageStats.get(name)?.files ?? 0,
    lines: languageStats.get(name)?.lines ?? 0,
    percent: totalLanguageBytes ? Math.round(((input.languageBytes[name] ?? 0) / totalLanguageBytes) * 1000) / 10 : 0,
  })).sort((a, b) => b.bytes - a.bytes || b.lines - a.lines);
  const detected = detectTechnologies(input.files, input.manifests, languages.map((language) => language.name));

  return {
    metadata: {
      description: input.repository.description,
      defaultBranch: input.repository.default_branch,
      visibility: input.repository.visibility ?? (input.repository.private ? "private" : "public"),
      stars: input.repository.stargazers_count,
      forks: input.repository.forks_count,
      openIssues: input.repository.open_issues_count,
      sizeKb: input.repository.size,
      pushedAt: input.repository.pushed_at,
    },
    metrics: {
      repositoryFiles: input.tree.filter((entry) => entry.type === "blob").length,
      scannedFiles: input.files.length,
      scannedLines,
      scannedBytes,
      directories: input.tree.filter((entry) => entry.type === "tree").length,
    },
    languages,
    fileTypes: [...fileTypeStats].map(([name, value]) => ({ name, ...value })).sort((a, b) => b.lines - a.lines),
    largestFiles: largestFiles.sort((a, b) => b.bytes - a.bytes).slice(0, 8),
    manifests: input.manifests,
    technologies: detected.technologies,
    dependencies: detected.dependencies,
  };
}

function detectTechnologies(files: RepositoryFile[], manifests: string[], languages: string[]) {
  const dependencies = new Set<string>();
  const technologies = new Set(languages);
  const packageFile = files.find((file) => file.path === "package.json");
  if (packageFile) {
    try {
      const manifest = JSON.parse(packageFile.content) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }).forEach((name) => dependencies.add(name));
    } catch {
      // A malformed manifest should not fail an otherwise valid scan.
    }
  }
  const requirements = files.find((file) => file.path === "requirements.txt");
  requirements?.content.split("\n").forEach((line) => {
    const name = line.trim().match(/^([A-Za-z0-9_.-]+)/)?.[1];
    if (name) dependencies.add(name);
  });
  const dependencySignals: Array<[RegExp, string]> = [
    [/^next$/i, "Next.js"], [/^react$/i, "React"], [/tailwind/i, "Tailwind CSS"],
    [/supabase/i, "Supabase"], [/prisma/i, "Prisma"], [/drizzle/i, "Drizzle"],
    [/express/i, "Express"], [/fastapi/i, "FastAPI"], [/django/i, "Django"],
    [/three/i, "Three.js"], [/stripe/i, "Stripe"], [/postgres|pg$/i, "PostgreSQL"],
  ];
  for (const dependency of dependencies) {
    for (const [pattern, label] of dependencySignals) if (pattern.test(dependency)) technologies.add(label);
  }
  manifests.forEach((manifest) => {
    if (/docker/i.test(manifest)) technologies.add("Docker");
    if (/cargo/i.test(manifest)) technologies.add("Rust");
    if (/go\.mod/i.test(manifest)) technologies.add("Go");
  });
  return { technologies: [...technologies].slice(0, 24), dependencies: [...dependencies].slice(0, 60) };
}

function shouldScanFile(filePath: string, ignore: Set<string>) {
  const segments = filePath.split("/");
  const baseName = segments.at(-1)?.toLowerCase() ?? "";
  return (
    !segments.some((segment) => ignore.has(segment)) &&
    (scannerPolicy.extensions.has(path.extname(filePath).toLowerCase()) ||
      scannerPolicy.securityConfigFiles.has(baseName) ||
      baseName.startsWith(".env."))
  );
}

function buildSystemDesignAssessment(
  files: RepositoryFile[],
  tree: Array<{ path: string; type: string }>,
  manifests: string[],
): SystemDesignAssessment {
  const paths = tree.map((entry) => entry.path.toLowerCase());
  const searchable = files.map((file) => `${file.path}\n${file.content}`).join("\n").toLowerCase();
  const evidenceFor = (signals: Array<[string, boolean]>) => signals.filter(([, present]) => present).map(([label]) => label);
  const hasRuntime = manifests.length > 0 || paths.some((file) => /(?:server|api|route|handler|controller)/.test(file));

  const trafficEvidence = evidenceFor([
    ["Caching or Redis references", /\b(redis|cache-control|unstable_cache|memcached)\b/.test(searchable)],
    ["Rate-limiting references", /\b(rate.?limit|throttl)/.test(searchable)],
    ["Queue or worker references", /\b(queue|worker|bullmq|celery|sidekiq|kafka|sqs)\b/.test(searchable)],
  ]);
  const dataEvidence = evidenceFor([
    ["Database schema or migrations", paths.some((file) => /(?:migration|schema|prisma|drizzle)/.test(file))],
    ["Pagination references", /\b(cursor|pagination|page.?size|limit\s*[:=(])/.test(searchable)],
    ["Index definitions", /\b(create\s+(?:unique\s+)?index|@@index|index\s*[:(])/.test(searchable)],
  ]);
  const failureEvidence = evidenceFor([
    ["Health-check route", paths.some((file) => /health|readiness|liveness/.test(file))],
    ["Retry or backoff logic", /\b(retr(?:y|ies)|backoff|circuit.?breaker)\b/.test(searchable)],
    ["Structured logging or error monitoring", /\b(sentry|datadog|opentelemetry|pino|winston|structlog)\b/.test(searchable)],
  ]);
  const regionEvidence = evidenceFor([
    ["Infrastructure configuration", paths.some((file) => /(?:terraform|pulumi|kubernetes|k8s|cloudformation|vercel\.json)/.test(file))],
    ["External session or cache store", /\b(redis|database.?session|session.?store)\b/.test(searchable)],
    ["Object storage references", /\b(s3|blob storage|cloudinary|supabase\.storage)\b/.test(searchable)],
  ]);
  const costEvidence = evidenceFor([
    ["Background jobs or queues", /\b(queue|worker|cron|scheduler)\b/.test(searchable)],
    ["Usage limits or budgets", /\b(budget|quota|usage.?limit|max_tokens)\b/.test(searchable)],
    ["Request caching", /\b(cache-control|unstable_cache|redis)\b/.test(searchable)],
  ]);

  const scenario = (
    id: SystemDesignScenario["id"],
    title: string,
    evidence: string[],
    riskReflection: string,
    readyReflection: string,
    nextStep: string,
  ): SystemDesignScenario => ({
    id,
    title,
    status: !hasRuntime ? "unknown" : evidence.length >= 2 ? "ready" : evidence.length === 1 ? "watch" : "risk",
    confidence: evidence.length > 0 ? "medium" : "low",
    reflection: !hasRuntime
      ? "This repository does not expose enough runtime structure for a useful static assessment."
      : evidence.length >= 2 ? readyReflection : riskReflection,
    evidence: evidence.length > 0 ? evidence : ["No clear implementation signal found in supported files"],
    nextStep,
  });

  const scenarios = [
    scenario("traffic-spike", "10× traffic spike", trafficEvidence, "A sudden traffic spike may reach application or database limits directly because protective capacity signals were not clear.", "The repository shows multiple traffic-control primitives, but load testing is still needed to find the real ceiling.", "Add a request limit to your busiest API route, then run a basic load test."),
    scenario("data-growth", "100× data growth", dataEvidence, "Large tables and list endpoints may slow down as data grows; pagination and index strategy are not evident.", "Schema, pagination, or indexing signals suggest data growth has been considered, but query plans remain unverified.", "Show long lists one page at a time, then add an index for the field users search most."),
    scenario("dependency-failure", "Upstream outage", failureEvidence, "A slow or unavailable dependency may cascade into user-facing failures because resilience and observability signals are limited.", "Health, retry, or observability primitives are present, reducing—but not eliminating—cascade risk.", "Make external requests stop after 10 seconds and retry no more than twice."),
    scenario("multi-region", "Multi-region deployment", regionEvidence, "State placement and infrastructure topology are unclear, so adding regions could introduce session, storage, or consistency failures.", "The repository contains some portable infrastructure or external-state signals; consistency requirements still need an explicit design.", "Stay in one region for now and write down where logins, uploads, and database writes live."),
    scenario("cost-pressure", "10× usage cost", costEvidence, "Usage may scale cost linearly because caching, quotas, and asynchronous work controls are not obvious.", "The repository contains cost-control primitives, but production usage and unit economics must confirm their effect.", "Turn on a cloud spending alert and track the cost of one successful user request."),
  ];
  const risks = scenarios.filter((item) => item.status === "risk").length;

  return {
    summary: !hasRuntime
      ? "System-design readiness is unknown because this repository exposes limited runtime structure."
      : risks > 0
        ? `${risks} of ${scenarios.length} growth scenarios lack clear safeguards in the scanned repository.`
        : "The repository contains useful scalability signals across the assessed scenarios.",
    disclaimer: "This is a static, repository-evidence review—not a capacity test. Infrastructure, production traffic, data shape, and managed-service configuration may change the outcome.",
    scenarios,
  };
}

async function scanFiles(files: RepositoryFile[], options: ScanOptions, onProgress?: ScanProgress) {
  const ignore = new Set(scannerPolicy.defaultIgnoreDirectories);
  for (const entry of options.ignore ?? []) {
    ignore.add(entry);
  }

  const selectedFiles = files.filter((file) => shouldScanFile(file.path, ignore));
  onProgress?.("reading", `Reading ${selectedFiles.length} supported source file${selectedFiles.length === 1 ? "" : "s"}.`);
  onProgress?.("analyzing", "Reviewing supported source files for risky code and exposed credentials.");
  return applySecurityRules(selectedFiles, { scanTier: options.scanTier ?? "mid", ignore: options.ignore });
}

export async function runGitHubScanWithToken(
  repoUrl: string,
  options: ScanOptions = {},
  providerToken?: string,
  onProgress?: ScanProgress,
) {
  if (!isValidGitHubUrl(repoUrl)) {
    throw new Error("Invalid GitHub repository URL.");
  }

  onProgress?.("validating", "Repository URL validated. Preparing read-only GitHub API access.");
  const repoName = extractRepoName(repoUrl);
  const [owner, repo] = repoName.split("/");
  const repositoryEndpoint = `/repos/${owner}/${repo}`;
  let userToken = providerToken;
  let publicRepository = false;
  let repositoryLoaded = false;
  let anonymousLimit: GitHubReadError | undefined;

  const githubRequest = async <T>(endpoint: string): Promise<T> => {
    if (userToken) {
      try {
        return await readGitHub<T>(endpoint, userToken);
      } catch (error) {
        if (!canRetryGitHubPublicly(error) || (repositoryLoaded && !publicRepository)) throw error;
        // A missing path or forbidden response does not invalidate a token globally.
        if (error instanceof GitHubReadError && (error.status === 401 || error.rateLimited)) userToken = undefined;
      }
    }

    try {
      if (anonymousLimit) throw anonymousLimit;
      const result = await readGitHub<T>(endpoint);
      if (endpoint === repositoryEndpoint) userToken = undefined;
      return result;
    } catch (error) {
      if (!(error instanceof GitHubReadError) || !error.rateLimited) throw error;
      anonymousLimit = error;
      const publicToken = process.env.GITHUB_TOKEN?.trim();
      if (!publicToken || publicToken === providerToken) throw error;

      // A shared credential must never grant access to a private repository.
      try {
        const metadata = await readGitHub<{ private: boolean; visibility?: string }>(repositoryEndpoint, publicToken);
        if (metadata.private !== false || (metadata.visibility && metadata.visibility !== "public")) {
          throw new GitHubReadError(404, false);
        }
        return endpoint === repositoryEndpoint ? metadata as T : await readGitHub<T>(endpoint, publicToken);
      } catch (fallbackError) {
        // The anonymous rate limit is the only confirmed failure when the
        // configured fallback cannot verify public access.
        if (!repositoryLoaded || (fallbackError instanceof GitHubReadError && fallbackError.status === 401)) {
          throw error;
        }
        throw fallbackError;
      }
    }
  };

  try {
    onProgress?.("cloning", "Reading the default branch through the GitHub API.");
    const repository = await githubRequest<{
      description: string | null; default_branch: string; visibility?: string; private: boolean;
      stargazers_count: number; forks_count: number; open_issues_count: number; size: number; pushed_at: string | null;
    }>(repositoryEndpoint);
    publicRepository = repository.private === false && (!repository.visibility || repository.visibility === "public");
    repositoryLoaded = true;
    const languageBytes = await githubRequest<Record<string, number>>(`/repos/${owner}/${repo}/languages`);
    const branch = await githubRequest<{ commit: { sha: string } }>(`/repos/${owner}/${repo}/branches/${encodeURIComponent(repository.default_branch)}`);
    const headSha = branch.commit.sha;
    const tree = await githubRequest<{
      sha: string;
      truncated: boolean;
      tree: Array<{ path: string; type: string; sha: string; size?: number }>;
    }>(`/repos/${owner}/${repo}/git/trees/${encodeURIComponent(headSha)}?recursive=1`);
    if (tree.truncated) {
      throw new Error("Repository is too large to scan safely in one request.");
    }

    onProgress?.("detecting", "Detecting package managers and repository manifests.");
    const rootEntries = tree.tree.filter((entry) => !entry.path.includes("/")).map((entry) => entry.path);
    const manifests = scannerPolicy.manifestFiles
      .filter((name) => rootEntries.includes(name));
    onProgress?.(
      "detecting",
      manifests.length > 0
        ? `Found ${manifests.join(", ")}. Supported pinned dependencies will be checked against OSV.`
        : "No supported manifest found at the repository root; continuing with source analysis.",
    );
    const ignore = new Set([...scannerPolicy.defaultIgnoreDirectories, ...(options.ignore ?? [])]);
    const scanScope = options.scanScope ?? "all";
    const scanDepth = readScanDepth(options.scanDepth) ?? "standard";
    const capabilities = depthCapabilities(scanDepth);
    const discoveredBlobs = tree.tree.filter((entry) => entry.type === "blob");
    const eligibleBlobs = discoveredBlobs.filter((entry) => {
      const isManifest = manifests.includes(entry.path);
      const isResolutionConfig = /(?:^|\/)(?:package\.json|tsconfig(?:\.[^/]+)?\.json|jsconfig(?:\.[^/]+)?\.json)$/i.test(entry.path);
      const sizeLimit = isManifest ? Math.min(5 * 1024 * 1024, scannerPolicy.limits.maxScanBytes) : scannerPolicy.limits.maxFileBytes;
      return (entry.size ?? sizeLimit + 1) <= sizeLimit &&
        (shouldScanFile(entry.path, ignore) || isManifest || isResolutionConfig) &&
        (isManifest || isResolutionConfig || shouldIncludeInScope(entry.path, scanScope));
    });
    const skippedLimitFiles: string[] = [];
    const blobs: typeof eligibleBlobs = [];
    let selectedBytes = 0;
    const tierFileLimit = scanLevelConfig[options.scanTier ?? "mid"].maxFiles;
    for (const blob of eligibleBlobs) {
      const blobBytes = blob.size ?? 0;
      if (blobs.length >= Math.min(tierFileLimit, scannerPolicy.limits.maxFiles) || selectedBytes + blobBytes > scannerPolicy.limits.maxScanBytes) {
        skippedLimitFiles.push(blob.path);
        continue;
      }
      blobs.push(blob);
      selectedBytes += blobBytes;
    }
    const files: RepositoryFile[] = [];
    const failedReadFiles: string[] = [];
    for (let index = 0; index < blobs.length; index += 10) {
      const batch = blobs.slice(index, index + 10);
      const loaded = await Promise.all(batch.map(async (blob) => {
        if (publicRepository) {
          const content = await readPublicBlob(owner, repo, headSha, blob);
          if (content !== null) return { path: blob.path, content };
        }
        const data = await githubRequest<{ content: string; encoding: string }>(`/repos/${owner}/${repo}/git/blobs/${blob.sha}`);
        if (data.encoding !== "base64") return null;
        return { path: blob.path, content: Buffer.from(data.content.replace(/\n/g, ""), "base64").toString("utf8") };
      }));
      loaded.forEach((file, batchIndex) => {
        if (file) files.push(file);
        else failedReadFiles.push(batch[batchIndex]?.path ?? "unknown");
      });
    }
    const analysisFiles = files.filter((file) =>
      shouldIncludeInScope(file.path, scanScope),
    );
    const dependencyScan = scanScope === "frontend" || !capabilities.dependencyAdvisories
      ? { findings: [] as Finding[], status: "skipped" as const, packagesQueried: 0, manifestsFound: 0 }
      : await scanKnownDependencies(files, onProgress, options.offline === true);
    const coverageComplete = skippedLimitFiles.length === 0 && failedReadFiles.length === 0;
    const graphAnalysis = scanScope === "all" && capabilities.moduleGraph
      ? analyzeFileReachability(analysisFiles, { coverageComplete, cloneDepth: scanDepth === "deep" ? "deep" : "standard", includeArchitecture: scanDepth !== "quick", includeComplexity: scanDepth === "deep" })
      : null;
    const graphFindings = graphAnalysis?.findings ?? [];
    const frontendFindings = capabilities.frontendRules && scanScope !== "backend" ? analyzeFrontend(analysisFiles) : [];
    const codeGraph: PersistedCodeGraphReport | null = graphAnalysis
      ? toPersistedCodeGraphReport(graphAnalysis, coverageComplete)
      : null;
    const rawFindings = [...dependencyScan.findings, ...await scanFiles(analysisFiles, options, onProgress), ...graphFindings, ...frontendFindings]
      .map(ensureFindingFingerprint);
    const analyzers = analyzersForDepth(scanDepth, scanScope);
    const pipeline = runFindingPipeline({
      files: analysisFiles,
      scope: scanScope,
      depth: scanDepth,
      discovered: discoveredBlobs.length,
      eligible: eligibleBlobs.length,
      skippedByPolicy: Math.max(0, discoveredBlobs.length - eligibleBlobs.length),
      skippedByLimits: skippedLimitFiles.length,
      failedReads: failedReadFiles.length,
      skippedLimitFiles,
      failedReadFiles,
      parsed: analysisFiles.length,
      findings: rawFindings,
      dependencyCoverage: {
        status: dependencyScan.status,
        manifestsFound: dependencyScan.manifestsFound,
        packagesQueried: dependencyScan.packagesQueried,
        detail: dependencyScan.status === "unavailable"
          ? "OSV advisory lookup failed; dependency results are incomplete."
          : dependencyScan.status === "offline"
            ? "Offline mode skipped live advisory lookup."
            : dependencyScan.status === "skipped"
              ? "No dependency advisory lookup ran for this scan."
              : `Queried ${dependencyScan.packagesQueried} pinned package versions.`,
      },
      advisoryFreshness: {
        source: dependencyScan.status === "checked" || dependencyScan.status === "unavailable" ? "osv" : "none",
        status: dependencyScan.status === "checked" ? "fresh" : dependencyScan.status === "unavailable" ? "unavailable" : dependencyScan.status === "offline" ? "offline" : "not-applicable",
        checkedAt: dependencyScan.status === "checked" ? new Date().toISOString() : null,
        detail: dependencyScan.status === "unavailable"
          ? "OSV was unreachable."
          : dependencyScan.status === "offline"
            ? "Live advisory lookup was disabled for this scan."
            : dependencyScan.status === "checked"
              ? "OSV query completed."
              : "No advisory lookup was required.",
      },
    });
    const findings: Finding[] = pipeline.legacyFindings.map((finding, index) => ({
      ...rawFindings.find((item) => item.fingerprint === finding.fingerprint) ?? rawFindings[index],
      ...finding,
      source: (rawFindings.find((item) => item.fingerprint === finding.fingerprint)?.source ?? finding.source) as Finding["source"],
    })).sort((a, b) => b.score - a.score);
    const coverage: CoverageReport = {
      ...pipeline.coverage,
      analyzersRun: analyzers.analyzersRun,
      analyzersSkipped: analyzers.analyzersSkipped,
    };
    const comparison = options.baseRef
      ? await compareWithBase({
          baseRef: options.baseRef,
          headRef: headSha,
          owner,
          repo,
          options,
          scanScope,
          githubRequest,
          currentFindings: findings,
        })
      : null;
    if (comparison) {
      const existing = new Set(comparison.existingFindingFingerprints);
      for (const finding of findings) {
        finding.changeStatus = finding.source === "code-graph" || finding.source === "regex"
          ? existing.has(finding.fingerprint!) ? "existing" : "new"
          : "not-compared";
      }
      const residueFindings = detectEngineeringResidue(
        findings.filter((finding): finding is Finding & { fingerprint: string } => Boolean(finding.fingerprint)),
        comparison.changedFiles,
      );
      findings.push(...residueFindings.map((finding) => {
        const normalized = runFindingPipeline({ files: analysisFiles, scope: scanScope, depth: scanDepth, findings: [finding] }).legacyFindings[0];
        return { ...finding, ...normalized, source: finding.source } as Finding;
      }));
      comparison.newFindingFingerprints.push(...residueFindings.map((finding) => finding.fingerprint));
      comparison.newFindingFingerprints.sort();
      findings.sort((a, b) => changeRank(a.changeStatus) - changeRank(b.changeStatus) || b.score - a.score);
    }
    const profile = buildRepositoryProfile({ repository, tree: tree.tree, files, manifests, languageBytes });
    const systemDesign = buildSystemDesignAssessment(files, tree.tree, manifests);
    onProgress?.("recommendations", "Ranking findings and generating remediation guidance.");

    return {
      repoUrl,
      repoName,
      findings,
      profile,
      publicRepository,
      systemDesign,
      aiFiles: analysisFiles.map((file) => ({
        path: file.path,
        content: file.content,
      })),
      codeGraph,
      coverage,
      scanDepth,
      revision: { headSha, baseSha: comparison?.baseSha ?? null, mode: comparison ? "change" as const : "full" as const },
      comparison,
    };
  } catch (error: unknown) {
    logServerError("github.scan_read_failed", error, {
      repositoryLoaded,
      publicRepository,
      status: error instanceof GitHubReadError ? error.status : undefined,
      rateLimited: error instanceof GitHubReadError ? error.rateLimited : undefined,
    });
    if (error instanceof GitHubReadError) {
      if (error.rateLimited) throw new Error("GitHub rate limit reached. Wait and try the scan again.");
      if ([403, 404].includes(error.status) && !repositoryLoaded) {
        throw new Error("GitHub repository was not found or authorization is required to access it.");
      }
      if ([401, 403, 404].includes(error.status) && !publicRepository) {
        throw new Error("GitHub authorization is required to access this repository.");
      }
      if (error.status === 409) throw new Error("GitHub repository is empty. Add at least one commit to scan.");
    }
    if (error instanceof Error && (error.message.includes("too large") || error.message === "Scan cancelled.")) throw error;
    throw new Error("Scan failed.");
  }
}

async function readPublicBlob(
  owner: string,
  repo: string,
  revision: string,
  blob: { path: string; size?: number; sha: string },
) {
  if (blob.size === undefined) return null;
  const filePath = blob.path.split("/").map(encodeURIComponent).join("/");
  try {
    const response = await fetch(
      `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(revision)}/${filePath}`,
      { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000) },
    );
    if (!response.ok || !response.body) return null;
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let bytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > blob.size) return null;
        chunks.push(Buffer.from(value));
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    const content = Buffer.concat(chunks);
    // Verify the bytes against the selected tree before using the public response.
    const sha = createHash("sha1").update(`blob ${bytes}\0`).update(content).digest("hex");
    return sha === blob.sha ? content.toString("utf8") : null;
  } catch {
    return null;
  }
}

function ensureFindingFingerprint(finding: Finding): Finding {
  return finding.fingerprint ? finding : {
    ...finding,
    schemaVersion: 1,
    fingerprint: findingFingerprint(finding.type, finding.file, `${finding.line}`),
  };
}

function changeRank(status: Finding["changeStatus"]) {
  if (status === "new") return 0;
  if (status === "not-compared") return 1;
  return 2;
}

async function compareWithBase(input: {
  baseRef: string;
  headRef: string;
  owner: string;
  repo: string;
  options: ScanOptions;
  scanScope: ScanScope;
  githubRequest: <T>(endpoint: string) => Promise<T>;
  currentFindings: Finding[];
}) {
  const comparison = await input.githubRequest<{
    base_commit: { sha: string };
    files?: Array<{ filename: string; status: string; additions: number; deletions: number }>;
  }>(`/repos/${input.owner}/${input.repo}/compare/${encodeURIComponent(input.baseRef)}...${encodeURIComponent(input.headRef)}`);
  const baseTree = await input.githubRequest<{
    truncated: boolean;
    tree: Array<{ path: string; type: string; sha: string; size?: number }>;
  }>(`/repos/${input.owner}/${input.repo}/git/trees/${comparison.base_commit.sha}?recursive=1`);
  if (baseTree.truncated) throw new Error("Base repository snapshot is too large to compare safely.");
  const ignore = new Set([...scannerPolicy.defaultIgnoreDirectories, ...(input.options.ignore ?? [])]);
  const eligible = baseTree.tree.filter((entry) => {
    const resolutionConfig = /(?:^|\/)(?:package\.json|tsconfig(?:\.[^/]+)?\.json|jsconfig(?:\.[^/]+)?\.json)$/i.test(entry.path);
    return entry.type === "blob" &&
      (entry.size ?? scannerPolicy.limits.maxFileBytes + 1) <= scannerPolicy.limits.maxFileBytes &&
      (shouldScanFile(entry.path, ignore) || resolutionConfig) &&
      (resolutionConfig || shouldIncludeInScope(entry.path, input.scanScope));
  });
  const selected: typeof eligible = [];
  let selectedBytes = 0;
  const fileLimit = Math.min(scanLevelConfig[input.options.scanTier ?? "mid"].maxFiles, scannerPolicy.limits.maxFiles);
  for (const blob of eligible) {
    const bytes = blob.size ?? 0;
    if (selected.length >= fileLimit || selectedBytes + bytes > scannerPolicy.limits.maxScanBytes) break;
    selected.push(blob);
    selectedBytes += bytes;
  }
  const files: RepositoryFile[] = [];
  for (let index = 0; index < selected.length; index += 10) {
    const loaded = await Promise.all(selected.slice(index, index + 10).map(async (blob) => {
      const data = await input.githubRequest<{ content: string; encoding: string }>(`/repos/${input.owner}/${input.repo}/git/blobs/${blob.sha}`);
      return data.encoding === "base64"
        ? { path: blob.path, content: Buffer.from(data.content.replace(/\n/g, ""), "base64").toString("utf8") }
        : null;
    }));
    files.push(...loaded.filter((file): file is RepositoryFile => file !== null));
  }
  const baseRegex = (await scanFiles(files, input.options)).map(ensureFindingFingerprint);
  const scanDepth = readScanDepth(input.options.scanDepth) ?? "standard";
  const baseGraph = input.scanScope === "all" && depthCapabilities(scanDepth).moduleGraph
    ? analyzeFileReachability(files, { coverageComplete: selected.length === eligible.length, cloneDepth: scanDepth === "deep" ? "deep" : "standard", includeArchitecture: scanDepth !== "quick", includeComplexity: scanDepth === "deep" }).findings.map(ensureFindingFingerprint)
    : [];
  const baseFrontend = input.scanScope !== "backend" && depthCapabilities(scanDepth).frontendRules
    ? analyzeFrontend(files).map(ensureFindingFingerprint)
    : [];
  const existingFindingFingerprints = [...new Set([...baseRegex, ...baseGraph, ...baseFrontend].map((finding) => finding.fingerprint!))].sort();
  const existing = new Set(existingFindingFingerprints);
  return {
    schemaVersion: 1 as const,
    baseRef: input.baseRef,
    baseSha: comparison.base_commit.sha,
    headSha: input.headRef,
    changedFiles: (comparison.files ?? []).map((file) => ({
      file: file.filename,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
    })).sort((a, b) => a.file.localeCompare(b.file)),
    existingFindingFingerprints,
    newFindingFingerprints: input.currentFindings
      .filter((finding) => (finding.source === "regex" || finding.source === "code-graph") && !existing.has(finding.fingerprint!))
      .map((finding) => finding.fingerprint!)
      .sort(),
    baseCoverageComplete: selected.length === eligible.length,
  };
}
