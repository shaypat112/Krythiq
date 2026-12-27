import { NextResponse } from "next/server";
import { normalizePairingCode } from "@/app/lib/cloud-terminal";
import { consumeCloudPairing, createCloudPairing } from "@/app/lib/server/cloudTerminalStore";
import { cloudClientKey, consumeCloudRateLimit } from "@/app/lib/server/cloudTerminalRateLimit";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";
import { logServerError } from "@/app/lib/server/logger";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";

export const runtime = "nodejs";
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  try {
    const { userId } = await requireVerifiedRequestAuth(request);
    const limit = consumeCloudRateLimit(`pair:${cloudClientKey(request, userId)}`, 12, 10 * 60_000);
    if (!limit.allowed) return json({ error: "Too many pairing attempts. Try again later." }, 429);
    const body = await request.json().catch(() => ({}));
    if (body?.action === "create") {
      const tokenId = typeof body?.tokenId === "string" ? body.tokenId : "";
      return json(await createCloudPairing(userId, tokenId), 201);
    }
    const code = normalizePairingCode(body?.code);
    if (!code) return json({ error: "Enter the 8-character pairing code." }, 400);
    const paired = await consumeCloudPairing(userId, code);
    if (!paired) return json({ error: "That pairing code is invalid or expired." }, 400);
    return json({ ok: true, token: paired });
  } catch (error) {
    if (error instanceof RequestAuthError) return json({ error: error.message }, error.status);
    const status = typeof error === "object" && error && "status" in error ? Number(error.status) : 503;
    if (status === 400) return json({ error: error instanceof Error ? error.message : "Unable to pair." }, 400);
    logServerError("cloud.pair_failed", error);
    return json({ error: "Unable to complete pairing." }, 503);
  }
}
