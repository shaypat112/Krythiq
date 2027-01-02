import { AiProviderError } from "./errors.js";
import { defaultOllamaHost, normalizeOllamaHost } from "./endpoint.js";
import { fetchJson } from "./http.js";
import type { AiProvider, CompletionRequest, CompletionResult } from "./types.js";

type TagsResponse = { models?: Array<{ name?: string; model?: string }> };
type ChatResponse = {
  model?: string;
  message?: { content?: string };
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
};

export function createOllamaProvider(host = defaultOllamaHost()): AiProvider {
  const origin = normalizeOllamaHost(host);

  async function tags(signal?: AbortSignal): Promise<string[]> {
    const body = (await fetchJson("ollama", `${origin}/api/tags`, { method: "GET" }, 5_000, signal)) as TagsResponse;
    if (!body || !Array.isArray(body.models)) {
      throw new AiProviderError("ollama", "malformed_response", "Ollama /api/tags did not return a models list.");
    }
    return body.models
      .map((model) => model.name || model.model || "")
      .filter((name) => name.length > 0);
  }

  async function chat(request: CompletionRequest, stream: boolean, onText?: (chunk: string) => void): Promise<CompletionResult> {
    if (!request.model.trim()) {
      throw new AiProviderError("ollama", "model_required", "Choose an installed Ollama model with --model. Run krythiq ai models --provider ollama.");
    }
    const installed = await tags(request.signal);
    if (!installed.includes(request.model) && !installed.some((name) => name === request.model || name.startsWith(`${request.model}:`))) {
      throw new AiProviderError(
        "ollama",
        "model_unavailable",
        `Ollama model '${request.model}' is not installed. Install it with ollama pull ${request.model}, or pick one of: ${installed.join(", ") || "(none)"}.`,
      );
    }

    const payload = {
      model: request.model,
      stream,
      messages: [
        ...(request.system ? [{ role: "system", content: request.system }] : []),
        { role: "user", content: request.prompt },
      ],
      options: {
        temperature: request.temperature ?? 0.2,
        num_predict: request.maxTokens ?? 800,
      },
      ...(request.json ? { format: "json" } : {}),
    };

    if (!stream) {
      const body = (await fetchJson(
        "ollama",
        `${origin}/api/chat`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) },
        request.timeoutMs ?? 60_000,
        request.signal,
      )) as ChatResponse;
      const text = body?.message?.content;
      if (typeof text !== "string") {
        throw new AiProviderError("ollama", "malformed_response", "Ollama chat response did not include message.content.");
      }
      if (request.json) validateJson(text);
      return {
        text,
        provider: "ollama",
        model: body.model || request.model,
        aiGenerated: true,
        usage: { inputTokens: body.prompt_eval_count, outputTokens: body.eval_count },
      };
    }

    const timeout = AbortSignal.timeout(request.timeoutMs ?? 60_000);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await fetch(`${origin}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new AiProviderError("ollama", "unreachable", `Ollama is unreachable: ${message}`);
    }
    if (!response.ok || !response.body) {
      throw new AiProviderError("ollama", "http_error", `Ollama chat failed: HTTP ${response.status}`);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let text = "";
    let model = request.model;
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        let chunk: ChatResponse & { done?: boolean };
        try {
          chunk = JSON.parse(line) as ChatResponse & { done?: boolean };
        } catch {
          throw new AiProviderError("ollama", "malformed_response", "Ollama stream contained a line that is not JSON.");
        }
        const piece = chunk.message?.content ?? "";
        if (piece) {
          text += piece;
          onText?.(piece);
        }
        if (chunk.model) model = chunk.model;
        if (chunk.done) {
          inputTokens = chunk.prompt_eval_count;
          outputTokens = chunk.eval_count;
        }
      }
    }
    if (request.json) validateJson(text);
    return { text, provider: "ollama", model, aiGenerated: true, usage: { inputTokens, outputTokens } };
  }

  return {
    id: "ollama",
    label: "Ollama (local)",
    capabilities: { streaming: true, structuredOutput: true, modelDiscovery: true, local: true, requiresApiKey: false },
    async status(signal) {
      try {
        const models = await tags(signal);
        return { ok: true, detail: models.length ? `Connected. Installed models: ${models.join(", ")}` : "Connected, but no models are installed. Run ollama pull <model>." };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, detail: `${message} Install Ollama from https://ollama.com and start the local service.` };
      }
    },
    listModels: tags,
    complete: (request) => chat(request, false),
    stream: (request, onText) => chat(request, true, onText),
  };
}

function validateJson(text: string) {
  try {
    JSON.parse(text);
  } catch {
    throw new AiProviderError("ollama", "invalid_structured_output", "Ollama returned text that is not valid JSON.");
  }
}
