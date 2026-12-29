import { AiProviderError } from "./errors.js";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function defaultOllamaHost(): string {
  return process.env.OLLAMA_HOST?.trim() || process.env.KRYTHIQ_OLLAMA_HOST?.trim() || "http://127.0.0.1:11434";
}

export function normalizeOllamaHost(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(trimmed.includes("://") ? trimmed : `http://${trimmed}`);
  } catch {
    throw new AiProviderError("ollama", "invalid_endpoint", `Ollama endpoint is not a valid URL: ${raw}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new AiProviderError("ollama", "invalid_endpoint", "Ollama endpoint must use http or https.");
  }
  if (url.username || url.password) {
    throw new AiProviderError("ollama", "invalid_endpoint", "Ollama endpoint must not include credentials.");
  }
  const host = url.hostname.toLowerCase();
  if (!LOOPBACK.has(host)) {
    throw new AiProviderError(
      "ollama",
      "remote_endpoint_rejected",
      "Ollama is limited to a local endpoint (localhost, 127.0.0.1, or ::1). Krythiq will not send source to a remote Ollama host.",
    );
  }
  return url.origin;
}
