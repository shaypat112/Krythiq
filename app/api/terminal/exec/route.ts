import { NextResponse } from "next/server";
import { parseCloudCommand } from "@/app/lib/cloud-terminal";
import { requireCloudOrSessionAuth } from "@/app/lib/server/cloudTerminalAuth";
import { cloudClientKey, consumeCloudRateLimit } from "@/app/lib/server/cloudTerminalRateLimit";
import { runCloudCommand } from "@/app/lib/server/cloudTerminalStatus";
import { logServerError } from "@/app/lib/server/logger";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const auth = await requireCloudOrSessionAuth(request);
    const limit = consumeCloudRateLimit(`exec:${cloudClientKey(request, auth.userId)}`, 40, 60_000);
    if (!limit.allowed) return NextResponse.json({ error: "Too many terminal commands." }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSec), "Cache-Control": "no-store" } });
    const body = await request.json().catch(() => ({}));
    const parsed = typeof body?.command === "string" && body.command.includes(" ")
      ? parseCloudCommand(body.command)
      : parseCloudCommand([body?.command, body?.repository].filter(Boolean).join(" "));
    if (!parsed) return NextResponse.json({ error: "Use a built-in command: status, tokens, scans, whoami, or scan owner/repo." }, { status: 400, headers: { "Cache-Control": "no-store" } });
    const result = await runCloudCommand(request, auth.userId, auth, parsed.command, parsed.repository);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof RequestAuthError) return NextResponse.json({ error: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
    const status = typeof error === "object" && error && "status" in error ? Number(error.status) : 503;
    if (status === 400) return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid command." }, { status: 400, headers: { "Cache-Control": "no-store" } });
    logServerError("cloud.exec_failed", error);
    return NextResponse.json({ error: "Unable to run that cloud command." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
