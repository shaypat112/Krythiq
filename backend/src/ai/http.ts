import { AiProviderError } from "./errors.js";

export async function fetchJson(
  provider: string,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: combined });
  } catch (error) {
    if (signal?.aborted) throw new AiProviderError(provider, "cancelled", "The AI request was cancelled.");
    const message = error instanceof Error ? error.message : String(error);
    throw new AiProviderError(provider, "unreachable", `${provider} is unreachable: ${message}`);
  }
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      throw new AiProviderError(provider, "malformed_response", `${provider} returned a response that is not JSON.`);
    }
  }
  if (!response.ok) {
    const detail = typeof body === "object" && body && "error" in body ? String((body as { error: unknown }).error) : `HTTP ${response.status}`;
    throw new AiProviderError(provider, "http_error", `${provider} request failed: ${detail}`);
  }
  return body;
}
