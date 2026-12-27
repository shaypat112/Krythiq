import { NextResponse } from "next/server";
import { normalizeCloudLabel } from "@/app/lib/cloud-terminal";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";
import { createCloudToken, getCloudTerminalStorageMode, listCloudTokens, revokeCloudToken } from "@/app/lib/server/cloudTerminalStore";
import { cloudClientKey, consumeCloudRateLimit } from "@/app/lib/server/cloudTerminalRateLimit";
import { logServerError } from "@/app/lib/server/logger";

export const runtime = "nodejs";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: Request) {
  try {
    const { userId } = await requireVerifiedRequestAuth(request);
    const tokens = await listCloudTokens(userId);
    return json({ tokens, storageMode: getCloudTerminalStorageMode() });
  } catch (error) {
    if (error instanceof RequestAuthError) return json({ error: error.message }, error.status);
    logServerError("cloud.tokens_list_failed", error);
    return json({ error: "Unable to load cloud tokens." }, 503);
  }
}

export async function POST(request: Request) {
  try {
    const { userId } = await requireVerifiedRequestAuth(request);
    const limit = consumeCloudRateLimit(`create:${cloudClientKey(request, userId)}`, 8, 60 * 60_000);
    if (!limit.allowed) return json({ error: "Too many tokens created. Try again later." }, 429);
    const body = await request.json().catch(() => ({}));
    const label = normalizeCloudLabel(body?.label) ?? "Mobile terminal";
    const created = await createCloudToken(userId, label);
    return json({ token: created.token, record: created.record }, 201);
  } catch (error) {
    if (error instanceof RequestAuthError) return json({ error: error.message }, error.status);
    const status = typeof error === "object" && error && "status" in error ? Number(error.status) : 503;
    if (status === 409) return json({ error: error instanceof Error ? error.message : "Token limit reached." }, 409);
    logServerError("cloud.tokens_create_failed", error);
    return json({ error: "Unable to create a cloud token." }, 503);
  }
}

export async function DELETE(request: Request) {
  try {
    const { userId } = await requireVerifiedRequestAuth(request);
    const tokenId = new URL(request.url).searchParams.get("tokenId") ?? "";
    const revoked = await revokeCloudToken(userId, tokenId);
    if (!revoked) return json({ error: "Token not found." }, 404);
    return json({ ok: true });
  } catch (error) {
    if (error instanceof RequestAuthError) return json({ error: error.message }, error.status);
    logServerError("cloud.tokens_revoke_failed", error);
    return json({ error: "Unable to revoke token." }, 503);
  }
}
