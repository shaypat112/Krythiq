import { readRegularFile } from "../utils/read-file.js";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import inquirer from "inquirer";
import stripAnsi from "strip-ansi";
import { requestDashboardAi } from "../utils/dashboard.js";
import { completeWithProvider, labelAiText } from "../ai/complete.js";
import { resolveRequestedProvider } from "../ai/registry.js";
import { loadAiSettings } from "../ai/settings.js";
import { redactSecrets } from "../ai/redact.js";

type Options = { yes?: boolean; json?: boolean; requestId?: string; file?: string[]; provider?: string; model?: string };

async function readContext(filename: string, maxBytes: number) {
  const buffer = await readRegularFile(filename, maxBytes);
  if (buffer.includes(0)) throw new Error(`${filename}: select a text file.`);
  const content = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  if (!content.trim()) throw new Error(`${filename}: file is empty.`);
  return { path: path.basename(filename), content };
}

function directProvider(options: Options) {
  const requested = resolveRequestedProvider(options.provider) ?? loadAiSettings().provider;
  if (!requested || requested === "hosted") return undefined;
  if (requested === "none") throw new Error("AI is disabled. Choose a provider with --provider.");
  return requested;
}

async function runDirect(provider: string, model: string | undefined, prompt: string, options: Options) {
  const result = await completeWithProvider({
    provider,
    model: model || options.model || loadAiSettings().model,
    prompt,
    maxTokens: 800,
  });
  const text = labelAiText(result.provider, result.model, result.text);
  if (options.json) console.log(JSON.stringify({ aiGenerated: true, provider: result.provider, model: result.model, analysis: text, usage: result.usage ?? null }, null, 2));
  else console.log(stripAnsi(text));
}

async function execute(action: "security-analysis" | "ask-codebase", payload: Record<string, unknown>, files: string[], cost: number, options: Options) {
  if (!options.yes) {
    if (!process.stdin.isTTY || options.json) throw new Error(`Add --yes to confirm uploading ${files.join(", ")} and spending ${cost} account Tokens.`);
    const answer = await inquirer.prompt([{ type: "confirm", name: "confirmed", default: false, message: `Send ${files.join(", ")} for hosted AI analysis (${cost} Tokens)?` }]);
    if (!answer.confirmed) return;
  }
  // Bind retries to the exact action and payload so a reused key cannot return another file's result.
  const digest = createHash("sha256").update(JSON.stringify({ action, payload })).digest("hex").slice(0, 32);
  const seed = options.requestId ?? randomUUID();
  if (!/^[A-Za-z0-9:_-]{1,80}$/.test(seed)) throw new Error("--request-id must contain 1–80 letters, digits, colons, underscores or hyphens.");
  const key = `cli:${seed}:${digest}`;
  console.error(`Request ID: ${seed}. Retry the identical command with --request-id ${seed} if the response is interrupted.`);
  const result = await requestDashboardAi(action, payload, key);
  if (options.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(stripAnsi(result.analysis ?? result.answer ?? ""));
    console.log(`\n${result.tokenCharge.cost} Tokens${result.tokenCharge.replayed ? " (cached; no additional charge)" : " charged"}. Balance: ${result.tokenCharge.balance} Tokens.`);
  }
}

export async function reviewCommand(file: string, options: Options) {
  try {
    const provider = directProvider(options);
    const context = await readContext(file, provider ? 32_000 : 4000);
    if (provider) {
      await runDirect(provider, options.model, `Review this file for security issues. File: ${context.path}\n\n${redactSecrets(context.content)}`, options);
      return;
    }
    await execute("security-analysis", { codeContext: context.content, filePath: context.path }, [file], 15, options);
  } catch (error) { console.error(error instanceof Error ? error.message : "Review failed."); process.exitCode = 1; }
}

export async function askCommand(question: string, options: Options) {
  try {
    if (!question.trim() || question.length > 2000) throw new Error("Provide a question of 1–2000 characters.");
    const files = [...new Set(options.file ?? [])];
    if (!files.length || files.length > 5) throw new Error("Select 1–5 files with --file.");
    const provider = directProvider(options);
    const relevantFiles = await Promise.all(files.map(file => readContext(file, provider ? 16_000 : 2000)));
    if (provider) {
      const context = relevantFiles.map((file) => `File: ${file.path}\n${redactSecrets(file.content)}`).join("\n\n");
      await runDirect(provider, options.model, `Answer the question using only the selected files.\nQuestion: ${question}\n\n${context}`, options);
      return;
    }
    await execute("ask-codebase", { question, codebaseContext: { architecture: "User-selected local files", summary: "Only the explicitly selected files are included.", relevantFiles } }, files, 10, options);
  } catch (error) { console.error(error instanceof Error ? error.message : "Question failed."); process.exitCode = 1; }
}
