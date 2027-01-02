import { NextResponse } from "next/server";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";

export const runtime = "nodejs";

const MAX_ERROR_LOG_CHARS = 8_000;

export async function POST(req: Request) {
  try {
    await requireVerifiedRequestAuth(req);
    const body = await req.json().catch(() => ({}));
    const errorLog = typeof body?.errorLog === "string" ? body.errorLog.trim() : "";
    if (!errorLog) {
      return NextResponse.json({ error: "Provide an error log to analyze." }, { status: 400 });
    }
    if (errorLog.length > MAX_ERROR_LOG_CHARS) {
      return NextResponse.json({ error: "Error logs must be 8,000 characters or fewer." }, { status: 413 });
    }

    const mistralKey = process.env.MISTRAL_API_KEY;
    if (!mistralKey) {
      return NextResponse.json({ error: "Analysis is temporarily unavailable." }, { status: 503 });
    }

    const completionRes = await fetch("https://api.mistral.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${mistralKey}`,
        "Content-Type": "application/json",
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        model: "mistral-large-latest",
        temperature: 0.2,
        messages: [
          { role: "system", content: "You are a senior dev. Fix this stack trace." },
          { role: "user", content: errorLog },
        ],
        max_tokens: 350,
      }),
    });

    if (!completionRes.ok) {
      return NextResponse.json({ error: "Unable to analyze this error log." }, { status: 502 });
    }

    const completion = await completionRes.json();
    const suggestion = completion?.choices?.[0]?.message?.content ?? "";

    return NextResponse.json({ suggestion });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: error.status === 403 ? error.message : "Unauthorized" }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to analyze this error log." }, { status: 500 });
  }
}
