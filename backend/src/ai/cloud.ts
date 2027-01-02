import Anthropic from "@anthropic-ai/sdk";
import { AiProviderError } from "./errors.js";
import { fetchJson } from "./http.js";
import type { AiProvider, CompletionRequest, CompletionResult, ProviderId } from "./types.js";

function requireKey(provider: ProviderId, envName: string): string {
  const key = process.env[envName]?.trim();
  if (!key) throw new AiProviderError(provider, "missing_credentials", `${envName} is not set. ${provider} was requested, so Krythiq will not fall back to another provider.`);
  return key;
}

function openAiCompatible(id: "mistral" | "groq", label: string, url: string, envName: string, defaultModel: string): AiProvider {
  return {
    id,
    label,
    capabilities: { streaming: false, structuredOutput: true, modelDiscovery: false, local: false, requiresApiKey: true },
    async status() {
      return process.env[envName]?.trim()
        ? { ok: true, detail: `${envName} is present. Network access is not tested by this check.` }
        : { ok: false, detail: `${envName} is not set.` };
    },
    async listModels() {
      return [process.env[`${id.toUpperCase()}_MODEL`] || defaultModel];
    },
    async complete(request: CompletionRequest): Promise<CompletionResult> {
      const apiKey = requireKey(id, envName);
      const body = (await fetchJson(
        id,
        url,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: request.model || defaultModel,
            temperature: request.temperature ?? 0.2,
            max_tokens: request.maxTokens ?? 800,
            ...(request.json ? { response_format: { type: "json_object" } } : {}),
            messages: [
              ...(request.system ? [{ role: "system", content: request.system }] : []),
              { role: "user", content: request.prompt },
            ],
          }),
        },
        request.timeoutMs ?? 30_000,
        request.signal,
      )) as { choices?: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      const text = body.choices?.[0]?.message?.content;
      if (typeof text !== "string") throw new AiProviderError(id, "malformed_response", `${label} response did not include message content.`);
      return {
        text,
        provider: id,
        model: request.model || defaultModel,
        aiGenerated: true,
        usage: { inputTokens: body.usage?.prompt_tokens, outputTokens: body.usage?.completion_tokens },
      };
    },
  };
}

export function createMistralProvider(): AiProvider {
  return openAiCompatible("mistral", "Mistral", "https://api.mistral.ai/v1/chat/completions", "MISTRAL_API_KEY", "mistral-large-latest");
}

export function createGroqProvider(): AiProvider {
  return openAiCompatible("groq", "Groq", "https://api.groq.com/openai/v1/chat/completions", "GROQ_API_KEY", "llama-3.3-70b-versatile");
}

export function createAnthropicProvider(apiKey?: string): AiProvider {
  return {
    id: "anthropic",
    label: "Anthropic",
    capabilities: { streaming: true, structuredOutput: false, modelDiscovery: false, local: false, requiresApiKey: true },
    async status() {
      const key = apiKey || process.env.ANTHROPIC_API_KEY;
      return key ? { ok: true, detail: "An Anthropic key is available. Network access is not tested by this check." } : { ok: false, detail: "No Anthropic key is configured." };
    },
    async listModels() {
      return [process.env.ANTHROPIC_MODEL || "claude-sonnet-4-20250514"];
    },
    async complete(request) {
      const key = apiKey || process.env.ANTHROPIC_API_KEY?.trim();
      if (!key) throw new AiProviderError("anthropic", "missing_credentials", "No Anthropic key is configured. Anthropic was requested, so Krythiq will not fall back to another provider.");
      const client = new Anthropic({ apiKey: key });
      try {
        const message = await client.messages.create({
          model: request.model,
          max_tokens: request.maxTokens ?? 800,
          temperature: request.temperature ?? 0.2,
          system: request.system,
          messages: [{ role: "user", content: request.prompt }],
        });
        const text = message.content.filter((block) => block.type === "text").map((block) => block.text).join("");
        return {
          text,
          provider: "anthropic",
          model: request.model,
          aiGenerated: true,
          usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
        };
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new AiProviderError("anthropic", "request_failed", `Anthropic request failed: ${detail}`);
      }
    },
    async stream(request, onText) {
      const key = apiKey || process.env.ANTHROPIC_API_KEY?.trim();
      if (!key) throw new AiProviderError("anthropic", "missing_credentials", "No Anthropic key is configured.");
      const client = new Anthropic({ apiKey: key });
      const stream = client.messages.stream({
        model: request.model,
        max_tokens: request.maxTokens ?? 800,
        system: request.system,
        messages: [{ role: "user", content: request.prompt }],
      });
      let text = "";
      for await (const chunk of stream) {
        if (chunk.type === "content_block_delta" && chunk.delta.type === "text_delta") {
          text += chunk.delta.text;
          onText(chunk.delta.text);
        }
      }
      return { text, provider: "anthropic", model: request.model, aiGenerated: true };
    },
  };
}
