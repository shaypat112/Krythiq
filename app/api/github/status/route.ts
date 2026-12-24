import { NextResponse } from "next/server";
import { getGitHubConnectionStatus } from "@/app/lib/server/githubConnection";
import { logServerError } from "@/app/lib/server/logger";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const { userId } = await requireVerifiedRequestAuth(request);
    const status = await getGitHubConnectionStatus(userId);
    return NextResponse.json({ status }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof RequestAuthError) return NextResponse.json({ error: "Unauthorized" }, { status: error.status });
    logServerError("github.connection_status_failed", error);
    return NextResponse.json({ error: "GitHub connection status is unavailable." }, { status: 503 });
  }
}
