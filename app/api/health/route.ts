import { NextResponse } from "next/server";
import { buildHealthReport, healthHttpStatus } from "@/app/lib/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const report = buildHealthReport();
  return NextResponse.json(report, {
    status: healthHttpStatus(report),
    headers: { "Cache-Control": "no-store" },
  });
}
