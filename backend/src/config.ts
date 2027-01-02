import fs from "fs/promises";
import path from "path";
import { pathToFileURL } from "url";
import { createRequire } from "module";
import { readRegularFile } from "./utils/read-file.js";

export interface KrythiqConfig {
  model?: string;
  traces?: {
    enabled?: boolean;
  };
  scan?: {
    ignore?: string[];
    ai?: boolean;
    aiModel?: string;
    publish?: boolean;
    rules?: string;
  };
  ai?: {
    provider?: string;
    model?: string;
    ollamaHost?: string;
  };
}

export function defineConfig(config: KrythiqConfig): KrythiqConfig {
  return config;
}

interface LoadedConfig {
  config: KrythiqConfig;
  source?: string;
  warnings: string[];
}

const CONFIG_FILES = [
  "krythiq.config.mjs",
  "krythiq.config.js",
  "krythiq.config.cjs",
  "krythiq.config.json",
  ".krythiq/config.json",
];

const TS_CONFIG = "krythiq.config.ts";

export async function loadConfig(cwd: string = process.cwd()): Promise<LoadedConfig> {
  const warnings: string[] = [];

  const found = await firstExisting(cwd, CONFIG_FILES);
  if (!found) {
    const tsPath = path.join(cwd, TS_CONFIG);
    if (await exists(tsPath)) {
      warnings.push(
        `Found ${TS_CONFIG} but it is not loadable at runtime. Rename to krythiq.config.mjs or krythiq.config.json.`
      );
    }
    return { config: {}, warnings };
  }

  try {
    const config = await importConfig(found);
    if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("Expected a config object.");
    if (config.scan?.ignore !== undefined && (!Array.isArray(config.scan.ignore) || config.scan.ignore.some(item => typeof item !== "string"))) throw new Error("scan.ignore must be an array of strings.");
    return { config, source: found, warnings };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    warnings.push(
      `Failed to load ${path.relative(cwd, found)}: ${message}`
    );
    return { config: {}, source: found, warnings };
  }
}

async function importConfig(filePath: string): Promise<KrythiqConfig | undefined> {
  if (filePath.endsWith(".json")) {
    const raw = (await readRegularFile(filePath, 1024 * 1024)).toString("utf8");
    return JSON.parse(raw);
  }

  if (filePath.endsWith(".cjs")) {
    const require = createRequire(import.meta.url);
    const mod = require(filePath);
    return mod?.default ?? mod;
  }

  const mod = await import(pathToFileURL(filePath).href);
  return mod?.default ?? mod;
}

async function firstExisting(cwd: string, files: string[]) {
  for (const file of files) {
    const p = path.join(cwd, file);
    if (await exists(p)) return p;
  }
  return undefined;
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}
