import { NextResponse } from "next/server";

import { RequestAuthError } from "@/app/lib/server/supabaseRest";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";
import { getServiceRoleHeaders } from "@/app/lib/server/admin";

export const runtime = "nodejs";

async function adminFetch(path: string, init: RequestInit = {}) {
  const { env, headers } = getServiceRoleHeaders();
  return fetch(`${env.url}${path}`, {
    ...init,
    headers: {
      ...headers,
      ...(init.headers ?? {}),
    },
  });
}

export async function POST(request: Request) {
  try {
    const { userId } = await requireVerifiedRequestAuth(request);

    const cleanupPaths = [
      `/rest/v1/notifications?user_id=eq.${encodeURIComponent(userId)}`,
      `/rest/v1/scan_history?user_id=eq.${encodeURIComponent(userId)}`,
      `/rest/v1/connected_repos?user_id=eq.${encodeURIComponent(userId)}`,
      `/rest/v1/team_members?user_id=eq.${encodeURIComponent(userId)}`,
      `/rest/v1/teams?owner_id=eq.${encodeURIComponent(userId)}`,
      `/rest/v1/webhook_endpoints?user_id=eq.${encodeURIComponent(userId)}`,
      `/rest/v1/user_settings?user_id=eq.${encodeURIComponent(userId)}`,
      `/rest/v1/billing_customers?user_id=eq.${encodeURIComponent(userId)}`,
      `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`,
    ];

    for (const path of cleanupPaths) {
      const res = await adminFetch(path, { method: "DELETE" });
      if (!res.ok && res.status !== 404) {
        return NextResponse.json({ error: "Failed to delete account data." }, { status: 500 });
      }
    }

    const deleteUserRes = await adminFetch(`/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      method: "DELETE",
    });

    if (!deleteUserRes.ok) {
      return NextResponse.json({ error: "Failed to delete auth user." }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: error.status === 403 ? error.message : "Unauthorized" }, { status: error.status });
    }
    return NextResponse.json({ error: "Unable to delete this account." }, { status: 500 });
  }
}
