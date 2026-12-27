import { NextResponse } from "next/server";
import { runPaidAiAction } from "@/app/lib/server/tokenLedger";

export const runtime = "nodejs";

type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 8_000;
const MAX_CONTEXT_CHARS = 16_000;

export async function POST(request: Request) {
  try {
    const { messages, context, model } = (await request.json()) as {
      messages?: ChatMessage[];
      context?: string;
      model?: string;
    };

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json({ error: "Missing messages." }, { status: 400 });
    }
    if (messages.length > MAX_MESSAGES) {
      return NextResponse.json({ error: "Too many chat messages." }, { status: 400 });
    }
    if (!messages.every((message) => message && ["system", "user", "assistant"].includes(message.role) && typeof message.content === "string" && message.content.length <= MAX_MESSAGE_CHARS)) {
      return NextResponse.json({ error: "Each chat message must be a bounded role and text pair." }, { status: 400 });
    }
    if (typeof context === "string" && context.length > MAX_CONTEXT_CHARS) {
      return NextResponse.json({ error: "Chat context is too large." }, { status: 413 });
    }

    const apiKey = process.env.MISTRAL_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "Chat is temporarily unavailable." },
        { status: 503 }
      );
    }

    const payloadMessages: ChatMessage[] = [];

    if (context?.trim()) {
      payloadMessages.push({
        role: "system",
        content:
          "You are a helpful repo scan assistant. Use the provided scan context to answer clearly and concisely.\n\n" +
          context.trim(),
      });
    }

    payloadMessages.push(...messages);

    return runPaidAiAction(request, "chat", async () => {
      const response = await fetch("https://api.mistral.ai/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(45_000),
        body: JSON.stringify({
          model: typeof model === "string" && model.length <= 80 ? model : process.env.MISTRAL_MODEL || "mistral-large-latest",
          temperature: 0.2,
          messages: payloadMessages,
          max_tokens: 800,
        }),
      });
      if (!response.ok) throw new Error(`Mistral request failed (${response.status}).`);
      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data?.choices?.[0]?.message?.content?.trim();
      if (!content) throw new Error("Mistral returned no usable response.");
      return { message: content };
    });
  } catch {
    return NextResponse.json({ error: "Unexpected server error." }, { status: 500 });
  }
}
