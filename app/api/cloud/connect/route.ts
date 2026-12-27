import { NextResponse } from "next/server";
import { requireCloudOrSessionAuth } from "@/app/lib/server/cloudTerminalAuth";
import { cloudClientKey, consumeCloudRateLimit } from "@/app/lib/server/cloudTerminalRateLimit";
import { loadCloudStatus } from "@/app/lib/server/cloudTerminalStatus";
import { logServerError } from "@/app/lib/server/logger";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const auth = await requireCloudOrSessionAuth(request);
    const limit = consumeCloudRateLimit(`connect:${cloudClientKey(request, auth.userId)}`, 60, 60_000);
    if (!limit.allowed) return NextResponse.json({ error: "Too many cloud requests." }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSec), "Cache-Control": "no-store" } });
    return NextResponse.json(await loadCloudStatus(request, auth.userId, auth), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof RequestAuthError) return NextResponse.json({ error: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
    logServerError("cloud.connect_failed", error);
    return NextResponse.json({ error: "Unable to load cloud status." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
