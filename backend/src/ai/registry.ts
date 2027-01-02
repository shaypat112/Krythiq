import { createAnthropicProvider, createGroqProvider, createMistralProvider } from "./cloud.js";
import { AiProviderError } from "./errors.js";
import { createOllamaProvider } from "./ollama.js";
import { configuredOllamaHost, loadAiSettings } from "./settings.js";
import { isProviderId, type AiProvider, type ProviderId } from "./types.js";

export function getProvider(id: ProviderId, options?: { anthropicKey?: string }): AiProvider | null {
  if (id === "none" || id === "hosted") return null;
  if (id === "ollama") return createOllamaProvider(configuredOllamaHost());
  if (id === "mistral") return createMistralProvider();
  if (id === "groq") return createGroqProvider();
  return createAnthropicProvider(options?.anthropicKey);
}

export function listProviders(): Array<{ id: ProviderId; label: string; local: boolean; requiresApiKey: boolean }> {
  return [
    { id: "none", label: "No AI", local: true, requiresApiKey: false },
    { id: "ollama", label: "Ollama (local)", local: true, requiresApiKey: false },
    { id: "mistral", label: "Mistral", local: false, requiresApiKey: true },
    { id: "groq", label: "Groq", local: false, requiresApiKey: true },
    { id: "anthropic", label: "Anthropic", local: false, requiresApiKey: true },
    { id: "hosted", label: "Krythiq hosted review", local: false, requiresApiKey: false },
  ];
}

export function resolveRequestedProvider(explicit?: string): ProviderId | undefined {
  if (!explicit) return undefined;
  if (!isProviderId(explicit)) {
    throw new AiProviderError(explicit, "unknown_provider", `Unknown provider '${explicit}'. Use none, ollama, mistral, groq, anthropic, or hosted.`);
  }
  return explicit;
}

export function configuredProvider(): ProviderId | undefined {
  return loadAiSettings().provider;
}

export function configuredModel(): string | undefined {
  return loadAiSettings().model;
}
