import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";

import type { InventoryEntry, ScanBudget, ScanScope, SourceFile } from "./types.ts";

const DEFAULT_IGNORE = new Set(["node_modules", ".git", ".next", "dist", "build", "coverage", "vendor"]);
const SOURCE_EXTENSIONS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts",
  ".py", ".go", ".rs", ".java", ".cs", ".php", ".rb", ".sh", ".sql", ".tf",
  ".toml", ".yaml", ".yml", ".css", ".scss", ".html", ".vue", ".svelte", ".astro",
]);
const CONFIG_NAMES = new Set([
  ".env", ".npmrc", ".pypirc", ".env.local", ".env.production", ".env.development",
  "vercel.json", "supabase.toml", "dockerfile", "package.json", "package-lock.json",
  "yarn.lock", "pnpm-lock.yaml", "requirements.txt", "poetry.lock", "go.mod", "cargo.toml",
  "tsconfig.json", "jsconfig.json",
]);

const frontendFilePattern = /\.(?:tsx|jsx|vue|svelte|astro|css|scss|sass|less|html)$/i;
const backendPathPattern = /(^|\/)(?:api|server|backend|database|db|prisma|supabase|routes?|controllers?|services?)(\/|$)/i;

export function shouldIncludeInScope(filePath: string, scope: ScanScope) {
  if (scope === "all") return true;
  const normalized = filePath.replaceAll("\\", "/");
  const isFrontend =
    frontendFilePattern.test(normalized) &&
    !backendPathPattern.test(normalized) &&
    !/(^|\/)(?:route|middleware|proxy)\.[jt]sx?$/i.test(normalized);
  return scope === "frontend" ? isFrontend : !isFrontend;
}

export function isSupportedScanPath(filePath: string) {
  const baseName = filePath.split("/").at(-1)?.toLowerCase() ?? "";
  const extension = path.posix.extname(filePath).toLowerCase();
  return SOURCE_EXTENSIONS.has(extension) || CONFIG_NAMES.has(baseName) || baseName.startsWith(".env.");
}

export function isIgnoredPath(filePath: string, ignoreDirectories: Set<string> = DEFAULT_IGNORE) {
  return filePath.split("/").some((segment) => ignoreDirectories.has(segment));
}

export async function inventoryLocalDirectory(root: string, options: {
  scope?: ScanScope;
  budget: ScanBudget;
  ignoreDirectories?: string[];
}): Promise<{
  root: string;
  entries: InventoryEntry[];
  files: SourceFile[];
  discovered: number;
  skippedByPolicy: number;
  skippedByLimits: number;
  unsupported: number;
  failedReads: number;
  skippedLimitFiles: string[];
  failedReadFiles: string[];
  unsupportedFiles: string[];
}> {
  const canonicalRoot = await realpath(root);
  const ignore = new Set([...DEFAULT_IGNORE, ...(options.ignoreDirectories ?? [])]);
  const scope = options.scope ?? "all";
  const discoveredPaths: Array<{ absolute: string; relative: string; size: number }> = [];
  const unsupportedFiles: string[] = [];
  let skippedByPolicy = 0;

  const walk = async (directory: string) => {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(canonicalRoot, absolute).replaceAll("\\", "/");
      if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) continue;
      if (entry.isSymbolicLink()) {
        skippedByPolicy += 1;
        continue;
      }
      if (entry.isDirectory()) {
        if (ignore.has(entry.name)) {
          skippedByPolicy += 1;
          continue;
        }
        await walk(absolute);
        continue;
      }
      if (!entry.isFile()) continue;
      if (isIgnoredPath(relative, ignore)) {
        skippedByPolicy += 1;
        continue;
      }
      if (!isSupportedScanPath(relative)) {
        unsupportedFiles.push(relative);
        continue;
      }
      if (!shouldIncludeInScope(relative, scope)) {
        skippedByPolicy += 1;
        continue;
      }
      const stats = await lstat(absolute);
      discoveredPaths.push({ absolute, relative, size: stats.size });
    }
  };

  await walk(canonicalRoot);
  discoveredPaths.sort((a, b) => a.relative.localeCompare(b.relative));

  const files: SourceFile[] = [];
  const entries: InventoryEntry[] = [];
  const skippedLimitFiles: string[] = [];
  const failedReadFiles: string[] = [];
  let selectedBytes = 0;
  let skippedByLimits = 0;
  let failedReads = 0;

  for (const item of discoveredPaths) {
    if (item.size > options.budget.maxFileBytes) {
      skippedByLimits += 1;
      skippedLimitFiles.push(item.relative);
      entries.push({ path: item.relative, size: item.size, eligible: false, reason: "limit" });
      continue;
    }
    if (files.length >= options.budget.maxFiles || selectedBytes + item.size > options.budget.maxScanBytes) {
      skippedByLimits += 1;
      skippedLimitFiles.push(item.relative);
      entries.push({ path: item.relative, size: item.size, eligible: false, reason: "limit" });
      continue;
    }
    try {
      const resolved = await realpath(item.absolute);
      const relativeToRoot = path.relative(canonicalRoot, resolved);
      if (relativeToRoot.startsWith("..") || path.isAbsolute(relativeToRoot)) {
        skippedByPolicy += 1;
        entries.push({ path: item.relative, size: item.size, eligible: false, reason: "symlink" });
        continue;
      }
      const content = await readFile(resolved, "utf8");
      if (content.includes("\u0000")) {
        unsupportedFiles.push(item.relative);
        entries.push({ path: item.relative, size: item.size, eligible: false, reason: "unsupported" });
        continue;
      }
      files.push({ path: item.relative, content });
      selectedBytes += item.size;
      entries.push({ path: item.relative, size: item.size, eligible: true });
    } catch {
      failedReads += 1;
      failedReadFiles.push(item.relative);
      entries.push({ path: item.relative, size: item.size, eligible: false, reason: "unreadable" });
    }
  }

  return {
    root: canonicalRoot,
    entries,
    files,
    discovered: discoveredPaths.length + unsupportedFiles.length + skippedByPolicy,
    skippedByPolicy,
    skippedByLimits,
    unsupported: unsupportedFiles.length,
    failedReads,
    skippedLimitFiles,
    failedReadFiles,
    unsupportedFiles,
  };
}
