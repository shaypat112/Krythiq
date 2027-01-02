import { getProvider, listProviders, resolveRequestedProvider } from "../ai/registry.js";
import { loadAiSettings, saveAiSettings } from "../ai/settings.js";
import { isProviderId } from "../ai/types.js";

export async function aiProvidersCommand(options: { json?: boolean }) {
  const providers = listProviders();
  if (options.json) {
    console.log(JSON.stringify({ providers }, null, 2));
    return;
  }
  console.log("AI providers\n");
  for (const provider of providers) {
    console.log(`- ${provider.id}: ${provider.label}${provider.local ? " (local)" : ""}${provider.requiresApiKey ? " — API key required" : ""}`);
  }
  console.log("\nLocal Ollama does not use Krythiq Tokens, dashboard sign-in, or cloud credentials.");
}

export async function aiModelsCommand(options: { provider?: string; json?: boolean }) {
  try {
    const id = resolveRequestedProvider(options.provider) ?? loadAiSettings().provider ?? "ollama";
    if (id === "none" || id === "hosted") {
      throw new Error(`${id} does not discover models locally.`);
    }
    const provider = getProvider(id);
    if (!provider) throw new Error(`Provider ${id} cannot list models.`);
    const models = await provider.listModels();
    if (options.json) console.log(JSON.stringify({ provider: id, models }, null, 2));
    else {
      console.log(`${provider.label} models`);
      if (!models.length) console.log("No models are installed.");
      for (const model of models) console.log(`- ${model}`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Could not list models.");
    process.exitCode = 1;
  }
}

export async function aiDoctorCommand(options: { provider?: string; json?: boolean }) {
  const id = resolveRequestedProvider(options.provider) ?? loadAiSettings().provider ?? "ollama";
  const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
  if (id === "none") {
    checks.push({ name: "AI", ok: true, detail: "AI is disabled." });
  } else if (id === "hosted") {
    checks.push({ name: "Hosted review", ok: true, detail: "Hosted review uses krythiq connect and account Tokens. This check does not contact the dashboard." });
  } else {
    const provider = getProvider(id);
    const status = provider ? await provider.status() : { ok: false, detail: "Provider is unavailable." };
    checks.push({ name: provider?.label ?? id, ok: status.ok, detail: status.detail });
  }
  const ok = checks.every((check) => check.ok);
  if (options.json) console.log(JSON.stringify({ ok, provider: id, checks }, null, 2));
  else {
    console.log("AI diagnostics\n");
    for (const check of checks) console.log(`[${check.ok ? "PASS" : "FAIL"}] ${check.name}: ${check.detail}`);
    console.log("\nThis check does not upload source, spend Tokens, or fall back to another provider.");
  }
  if (!ok) process.exitCode = 1;
}

export async function aiConfigureCommand(options: { provider?: string; model?: string; host?: string; json?: boolean }) {
  try {
    if (options.provider && !isProviderId(options.provider)) {
      throw new Error(`Unknown provider '${options.provider}'.`);
    }
    if (!options.provider && !options.model && !options.host) {
      const current = loadAiSettings();
      if (options.json) console.log(JSON.stringify(current, null, 2));
      else console.log(JSON.stringify(current, null, 2));
      return;
    }
    const saved = saveAiSettings({
      provider: options.provider && isProviderId(options.provider) ? options.provider : undefined,
      model: options.model,
      ollamaHost: options.host,
    });
    if (options.json) console.log(JSON.stringify(saved, null, 2));
    else {
      console.log("Saved local AI settings.");
      console.log(JSON.stringify(saved, null, 2));
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Could not save AI settings.");
    process.exitCode = 1;
  }
}
