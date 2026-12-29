export type ProviderId = "none" | "ollama" | "mistral" | "groq" | "anthropic" | "hosted";

export type ProviderCapabilities = {
  streaming: boolean;
  structuredOutput: boolean;
  modelDiscovery: boolean;
  local: boolean;
  requiresApiKey: boolean;
};

export type CompletionRequest = {
  model: string;
  system?: string;
  prompt: string;
  maxTokens?: number;
  temperature?: number;
  json?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export type CompletionResult = {
  text: string;
  provider: ProviderId;
  model: string;
  aiGenerated: true;
  usage?: { inputTokens?: number; outputTokens?: number };
};

export type ProviderStatus = {
  ok: boolean;
  detail: string;
};

export interface AiProvider {
  id: ProviderId;
  label: string;
  capabilities: ProviderCapabilities;
  status(signal?: AbortSignal): Promise<ProviderStatus>;
  listModels(signal?: AbortSignal): Promise<string[]>;
  complete(request: CompletionRequest): Promise<CompletionResult>;
  stream?(request: CompletionRequest, onText: (chunk: string) => void): Promise<CompletionResult>;
}

export const PROVIDER_IDS: ProviderId[] = ["none", "ollama", "mistral", "groq", "anthropic", "hosted"];

export function isProviderId(value: string): value is ProviderId {
  return (PROVIDER_IDS as string[]).includes(value);
}
