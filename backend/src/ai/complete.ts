import { getProvider, resolveRequestedProvider, configuredModel } from "./registry.js";
import { boundContext, LOCAL_SYSTEM_GUARD, redactSecrets } from "./redact.js";
import type { CompletionResult, ProviderId } from "./types.js";
import { AiProviderError } from "./errors.js";

export async function completeWithProvider(input: {
  provider: string;
  model?: string;
  system?: string;
  prompt: string;
  maxTokens?: number;
  json?: boolean;
  stream?: (chunk: string) => void;
  anthropicKey?: string;
}): Promise<CompletionResult> {
  const id = resolveRequestedProvider(input.provider);
  if (!id || id === "none" || id === "hosted") {
    throw new AiProviderError(input.provider, "invalid_provider", "Choose ollama, mistral, groq, or anthropic for a direct model request.");
  }
  const model = input.model || configuredModel();
  if (!model) {
    throw new AiProviderError(id, "model_required", `Choose a model with --model for provider ${id}.`);
  }
  const provider = getProvider(id, { anthropicKey: input.anthropicKey });
  if (!provider) throw new AiProviderError(id, "invalid_provider", `Provider ${id} cannot run a completion.`);
  const request = {
    model,
    system: input.system ?? LOCAL_SYSTEM_GUARD,
    prompt: boundContext(redactSecrets(input.prompt), 24_000),
    maxTokens: input.maxTokens,
    json: input.json,
  };
  if (input.stream && provider.stream) return provider.stream(request, input.stream);
  return provider.complete(request);
}

export function labelAiText(provider: ProviderId | string, model: string, text: string): string {
  return `AI-generated (${provider}/${model}). This is not a deterministic finding.\n\n${text}`;
}
