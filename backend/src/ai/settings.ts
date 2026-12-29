import Conf from "conf";
import { defaultOllamaHost, normalizeOllamaHost } from "./endpoint.js";
import { isProviderId, type ProviderId } from "./types.js";

export type AiSettings = {
  provider?: ProviderId;
  model?: string;
  ollamaHost?: string;
};

function store() {
  return new Conf<AiSettings>({
    projectName: "krythiq",
    configName: "ai",
    configFileMode: 0o600,
    ...(process.env.KRYTHIQ_CONFIG_DIR ? { cwd: process.env.KRYTHIQ_CONFIG_DIR } : {}),
  });
}

export function loadAiSettings(): AiSettings {
  try {
    const saved = store().store;
    const provider = typeof saved.provider === "string" && isProviderId(saved.provider) ? saved.provider : undefined;
    const model = typeof saved.model === "string" && saved.model.trim() ? saved.model.trim() : undefined;
    const ollamaHost = typeof saved.ollamaHost === "string" && saved.ollamaHost.trim() ? normalizeOllamaHost(saved.ollamaHost) : undefined;
    return { provider, model, ollamaHost };
  } catch {
    return {};
  }
}

export function saveAiSettings(next: AiSettings): AiSettings {
  const current = loadAiSettings();
  const merged: AiSettings = {
    provider: next.provider ?? current.provider,
    model: next.model ?? current.model,
    ollamaHost: next.ollamaHost ? normalizeOllamaHost(next.ollamaHost) : current.ollamaHost,
  };
  const conf = store();
  if (merged.provider) conf.set("provider", merged.provider);
  if (merged.model) conf.set("model", merged.model);
  if (merged.ollamaHost) conf.set("ollamaHost", merged.ollamaHost);
  return merged;
}

export function configuredOllamaHost(): string {
  return loadAiSettings().ollamaHost || defaultOllamaHost();
}
