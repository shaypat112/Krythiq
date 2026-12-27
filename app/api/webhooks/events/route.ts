import { NextResponse } from "next/server";
import { isWebhookEventStatus } from "@/app/lib/webhook-events";
import { listWebhookEvents } from "@/app/lib/server/inbound-webhooks";
import { requireWebhookAdmin } from "@/app/lib/server/webhook-admin";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";
import { logServerError } from "@/app/lib/server/logger";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    await requireWebhookAdmin(request);
    const url = new URL(request.url);
    const statusParam = url.searchParams.get("status");
    const status = isWebhookEventStatus(statusParam) ? statusParam : undefined;
    const limit = Number(url.searchParams.get("limit") ?? "50");
    const events = await listWebhookEvents({
      limit: Number.isFinite(limit) ? limit : 50,
      status,
    });
    return NextResponse.json(
      { events },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    logServerError("webhook.events.list_failed", error);
    return NextResponse.json({ error: "Unable to load webhook events." }, { status: 500 });
  }
}
