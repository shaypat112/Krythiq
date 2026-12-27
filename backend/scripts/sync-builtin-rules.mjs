#!/usr/bin/env node
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const source = path.join(repoRoot, "app/lib/scanner/rules/security-rules.json");
const destinationDir = path.join(repoRoot, "backend/src/rules");
const destination = path.join(destinationDir, "security-rules.json");

await mkdir(destinationDir, { recursive: true });
await copyFile(source, destination);
console.log(`Synced ${path.relative(repoRoot, source)} -> ${path.relative(repoRoot, destination)}`);
