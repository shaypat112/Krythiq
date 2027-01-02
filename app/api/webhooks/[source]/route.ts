import { NextResponse } from "next/server";
import { ingestWebhookRequest } from "@/app/lib/server/inbound-webhooks";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ source: string }> },
) {
  const { source } = await context.params;
  const rawBody = await request.text();
  const result = await ingestWebhookRequest({
    source,
    rawBody,
    headers: request.headers,
  });
  return NextResponse.json(result.body, {
    status: result.status,
    headers: result.headers,
  });
}
