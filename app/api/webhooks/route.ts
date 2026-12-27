import { NextResponse } from "next/server";
import { ingestWebhookRequest } from "@/app/lib/server/inbound-webhooks";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const url = new URL(request.url);
  const source =
    request.headers.get("x-krythiq-webhook-source") ||
    url.searchParams.get("source");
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
