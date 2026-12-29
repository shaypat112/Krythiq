import { spawn } from "child_process";
import { constants } from "node:os";
import chalk from "chalk";
import Anthropic from "@anthropic-ai/sdk";
import { getApiKey } from "../utils/config.js";
import { extractTraces } from "../utils/trace-extractor.js";
import stripAnsi from "strip-ansi";
import { loadConfig } from "../config.js";
import { completeWithProvider } from "../ai/complete.js";
import { resolveRequestedProvider } from "../ai/registry.js";
import { loadAiSettings } from "../ai/settings.js";
import { redactSecrets } from "../ai/redact.js";

interface RunOptions {
  ai: boolean;
  model: string;
  verbose: boolean;
  provider?: string;
}

const HEADER = chalk.dim("●") + " " + chalk.bold("krythiq");
const DEFAULT_MODEL = "claude-sonnet-4-20250514";

export async function runCommand(userCommand: string, options: RunOptions) {
  if (!userCommand.trim()) {
    console.error(chalk.red("\nError: command must not be empty.\n"));
    process.exitCode = 1;
    return;
  }
  const { config, warnings, source } = await loadConfig();
  if (options.verbose && warnings.length) {
    for (const warning of warnings) {
      console.log(chalk.yellow(`\n${HEADER} ${warning}\n`));
    }
  }
  if (options.verbose && source) {
    console.log(chalk.dim(`${HEADER} using config ${source}\n`));
  }

  const traceConfig = config.traces ?? {};
  const envModel =
    process.env.KRYTHIQ_TRACE_MODEL ||
    process.env.KRYTHIQ_MODEL ||
    process.env.ANTHROPIC_MODEL;
  const model =
    options.model !== DEFAULT_MODEL
      ? options.model
      : envModel || config.model || DEFAULT_MODEL;

  const apiKey = await getApiKey();
  const tracesEnabled = traceConfig.enabled ?? true;
  const savedAi = loadAiSettings();
  const requestedProvider = resolveRequestedProvider(options.provider);
  const directProvider = requestedProvider && requestedProvider !== "hosted" && requestedProvider !== "none" && requestedProvider !== "anthropic"
    ? requestedProvider
    : undefined;
  const aiEnabled = Boolean(options.ai && tracesEnabled && (directProvider || apiKey || requestedProvider === "anthropic"));

  // Print banner
  console.log(
    `\n${HEADER} ${chalk.dim("watching")} — node ${process.version}`
  );
  if (aiEnabled) {
    console.log(
      `${chalk.dim("●")} ${chalk.dim("AI trace analysis")} ${chalk.green("enabled")} ${chalk.dim(`(${model.split("-")[1] ?? model})\n`)}`
    );
  } else if (options.ai && !tracesEnabled) {
    console.log(
      chalk.yellow(
        `${chalk.dim("●")} AI disabled — traces are disabled in config\n`
      )
    );
  } else if (options.ai && !directProvider && !apiKey) {
    console.log(
      chalk.yellow(
        `${chalk.dim("●")} AI disabled — run ${chalk.cyan("krythiq auth")} to enable trace analysis, or pass --provider ollama --model <model>\n`
      )
    );
  }

  // Parse and spawn
  const child = spawn(userCommand, [], {
    stdio: ["inherit", "pipe", "pipe"],
    shell: true,
    env: { ...process.env },
  });

  let stderrBuffer = "";
  const pendingAnalyses = new Set<Promise<void>>();

  // Pipe stdout through
  child.stdout?.on("data", (data: Buffer) => {
    process.stdout.write(data);
  });

  // Buffer stderr for trace detection
  child.stderr?.on("data", (data: Buffer) => {
    const raw = data.toString();
    process.stderr.write(data); // still show it

    if (!aiEnabled) return;
    stderrBuffer = (stderrBuffer + stripAnsi(raw)).slice(-64_000);

    // Look for a complete stack trace
    const traces = extractTraces(stderrBuffer);
    if (traces.length > 0) {
      stderrBuffer = ""; // clear so we don't re-analyze
      const analysis = Promise.all(
        traces.map((trace) => analyzeTrace(trace, model, apiKey, directProvider, options.model !== DEFAULT_MODEL ? options.model : savedAi.model)),
      ).then(() => undefined);
      pendingAnalyses.add(analysis);
      void analysis.finally(() => pendingAnalyses.delete(analysis));
    }
  });

  const forwardInterrupt = () => child.kill("SIGINT");
  const forwardTermination = () => child.kill("SIGTERM");
  process.on("SIGINT", forwardInterrupt);
  process.on("SIGTERM", forwardTermination);

  let startFailed = false;
  child.once("error", (err) => {
    startFailed = true;
    console.error(chalk.red(`\n${HEADER} failed to start process: ${err.message}\n`));
  });

  child.once("close", async (code, signal) => {
    process.off("SIGINT", forwardInterrupt);
    process.off("SIGTERM", forwardTermination);
    await Promise.allSettled(pendingAnalyses);
    if (startFailed) {
      process.exitCode = 1;
      return;
    }
    if (signal) {
      console.log(`\n${HEADER} ${chalk.dim("process terminated by")} ${chalk.red(signal)}\n`);
      process.exitCode = 128 + constants.signals[signal];
      return;
    }
    if (code !== 0) {
      console.log(
        `\n${HEADER} ${chalk.dim("process exited with code")} ${chalk.red(code ?? "null")}\n`
      );
    }
    process.exitCode = code ?? 1;
  });
}

async function analyzeTrace(trace: string, model: string, apiKey: string | undefined, directProvider?: string, directModel?: string) {
  if (directProvider) {
    const divider = chalk.dim("─".repeat(50));
    console.log(`\n${divider}`);
    console.log(`${HEADER} ${chalk.bold("— AI-generated trace analysis")}\n`);
    try {
      const chosen = directModel || (directProvider === "anthropic" ? model : "");
      process.stdout.write("  ");
      await completeWithProvider({
        provider: directProvider,
        model: chosen || undefined,
        anthropicKey: apiKey,
        prompt: `Explain this stack trace. Identify the root cause, why it happens, and a minimal fix.\n\n${redactSecrets(trace)}`,
        maxTokens: 800,
        stream: (chunk) => process.stdout.write(chalk.white(chunk.replace(/\n/g, "\n  "))),
      });
      console.log(`\n${divider}\n`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.log(chalk.yellow(`  AI analysis unavailable: ${message}\n`));
      console.log(`${divider}\n`);
    }
    return;
  }
  if (!apiKey) return;
  const client = new Anthropic({ apiKey });

  const divider = chalk.dim("─".repeat(50));
  console.log(`\n${divider}`);
  console.log(`${HEADER} ${chalk.bold("— trace analysis")}\n`);

  try {
    const stream = client.messages.stream({
      model,
      max_tokens: 800,
      system: `You are an expert debugger embedded in a developer's terminal. 
When given a stack trace or error output, you:
1. Identify the root cause in ONE short sentence
2. Explain why it happens (2-3 sentences max)
3. Give the minimal code fix, if applicable
4. State your confidence percentage

Format your response like this (no markdown headers, keep it concise):
Root cause: <one sentence>
<blank line>
Why: <2-3 sentences>
<blank line>  
Fix: <code block or instruction>
<blank line>
Confidence: <X>%`,
      messages: [
        {
          role: "user",
          content: `Stack trace:\n\n${trace}`,
        },
      ],
    });

    process.stdout.write("  ");
    for await (const chunk of stream) {
      if (
        chunk.type === "content_block_delta" &&
        chunk.delta.type === "text_delta"
      ) {
        // indent output
        const text = chunk.delta.text.replace(/\n/g, "\n  ");
        process.stdout.write(chalk.white(text));
      }
    }

    console.log(`\n${divider}\n`);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.log(
      chalk.yellow(`  AI analysis unavailable: ${message}\n`)
    );
    console.log(`${divider}\n`);
  }
}
