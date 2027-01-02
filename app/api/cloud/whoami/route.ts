import { NextResponse } from "next/server";
import { requireCloudOrSessionAuth } from "@/app/lib/server/cloudTerminalAuth";
import { runCloudCommand } from "@/app/lib/server/cloudTerminalStatus";
import { logServerError } from "@/app/lib/server/logger";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const auth = await requireCloudOrSessionAuth(request);
    return NextResponse.json(await runCloudCommand(request, auth.userId, auth, "whoami", null), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof RequestAuthError) return NextResponse.json({ error: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
    logServerError("cloud.whoami_failed", error);
    return NextResponse.json({ error: "Unable to identify this cloud session." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
