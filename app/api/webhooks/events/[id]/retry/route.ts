import { NextResponse } from "next/server";
import { retryWebhookEvent } from "@/app/lib/server/inbound-webhooks";
import { requireWebhookAdmin } from "@/app/lib/server/webhook-admin";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";
import { logServerError } from "@/app/lib/server/logger";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    await requireWebhookAdmin(request);
    const { id } = await context.params;
    if (!id?.trim()) {
      return NextResponse.json({ error: "Missing webhook event id." }, { status: 400 });
    }
    const result = await retryWebhookEvent(decodeURIComponent(id));
    if (result.status !== 200) {
      return NextResponse.json(
        { error: result.error, event: "event" in result ? result.event : undefined },
        { status: result.status },
      );
    }
    return NextResponse.json({ ok: true, event: result.event });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    logServerError("webhook.events.retry_failed", error);
    return NextResponse.json({ error: "Unable to retry webhook event." }, { status: 500 });
  }
}
