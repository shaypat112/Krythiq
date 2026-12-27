import "server-only";

import { isCloudToken } from "@/app/lib/cloud-terminal";
import { requireCliAuth } from "./cliAuth";
import { authenticateCloudToken } from "./cloudTerminalStore";
import { requireVerifiedRequestAuth } from "./requestAuth";
import { extractBearerToken, RequestAuthError } from "./supabaseRest";

export async function requireCloudOrSessionAuth(request: Request) {
  const bearer = extractBearerToken(request) ?? "";
  if (isCloudToken(bearer)) {
    const cloud = await authenticateCloudToken(bearer);
    if (!cloud) throw new RequestAuthError("Cloud token expired or was revoked.");
    return { userId: cloud.userId, tokenId: cloud.tokenId, via: "cloud" as const, label: cloud.label, prefix: cloud.prefix };
  }
  if (/^kry_cli_/.test(bearer)) {
    const cli = await requireCliAuth(request);
    return { userId: cli.userId, tokenId: cli.tokenId, via: "cli" as const, label: "CLI", prefix: "kry_cli_" };
  }
  const session = await requireVerifiedRequestAuth(request);
  return { userId: session.userId, tokenId: null, via: "session" as const, label: "Browser", prefix: null };
}
