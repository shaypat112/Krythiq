import "server-only";

import { isAdminAccess } from "@/app/lib/server/admin";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";

export async function requireWebhookAdmin(request: Request) {
  const credentials = await requireVerifiedRequestAuth(request);
  const allowed = await isAdminAccess(credentials.accessToken, credentials.userId).catch(
    () => false,
  );
  if (!allowed) {
    throw new RequestAuthError("Administrator access required.", 403);
  }
  return credentials;
}
