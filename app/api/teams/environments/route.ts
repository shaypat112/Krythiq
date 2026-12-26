import { NextResponse } from "next/server";
import {
  RequestAuthError,
  getSupabaseEnv,
  requireRequestAuth,
  supabaseFetch,
} from "@/app/lib/server/supabaseRest";
import { adminSupabaseFetch, isAdminAccess } from "@/app/lib/server/admin";
import { canManageTeam } from "@/app/lib/server/teams";

export const runtime = "nodejs";

function slugify(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const { accessToken, userId } = await requireRequestAuth(request);
    const teamId = searchParams.get("teamId");

    if (!teamId) {
      return NextResponse.json(
        { error: "Missing teamId." },
        { status: 400 },
      );
    }

    const env = getSupabaseEnv();
    const isAdmin = await isAdminAccess(accessToken, userId).catch(() => false);
    const res = isAdmin
      ? await adminSupabaseFetch(
          `team_environments?team_id=eq.${teamId}&select=id,team_id,repo_id,name,slug,provider,github_owner,metadata,created_at,updated_at&order=created_at.desc`,
        )
      : await supabaseFetch(
          env,
          `team_environments?team_id=eq.${teamId}&select=id,team_id,repo_id,name,slug,provider,github_owner,metadata,created_at,updated_at&order=created_at.desc`,
          { accessToken },
        );

    if (!res.ok) {
      return NextResponse.json({ error: await res.text() }, { status: 500 });
    }

    return NextResponse.json({ environments: await res.json() });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: "Unexpected server error." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const { accessToken, userId } = await requireRequestAuth(request);
    const {
      teamId,
      name,
      githubOwner,
      repoId,
      provider,
      metadata,
    } = await request.json();

    if (!teamId || !name) {
      return NextResponse.json(
        { error: "Missing teamId or name." },
        { status: 400 },
      );
    }

    const canManage = await canManageTeam(accessToken, userId, String(teamId));
    if (!canManage) {
      return NextResponse.json(
        { error: "Only team admins can create environments." },
        { status: 403 },
      );
    }

    const env = getSupabaseEnv();
    const slug = slugify(String(name));
    const isAdmin = await isAdminAccess(accessToken, userId).catch(() => false);
    const res = isAdmin
      ? await adminSupabaseFetch("team_environments", {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({
            team_id: teamId,
            repo_id: repoId ?? null,
            name,
            slug,
            provider: provider ?? "github",
            github_owner: githubOwner ?? null,
            metadata: metadata ?? {},
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }),
        })
      : await supabaseFetch(env, "team_environments", {
          method: "POST",
          accessToken,
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({
            team_id: teamId,
            repo_id: repoId ?? null,
            name,
            slug,
            provider: provider ?? "github",
            github_owner: githubOwner ?? null,
            metadata: metadata ?? {},
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }),
        });

    if (!res.ok) {
      return NextResponse.json({ error: await res.text() }, { status: 500 });
    }

    const rows = await res.json();
    return NextResponse.json({ environment: rows?.[0] ?? null });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: "Unexpected server error." }, { status: 500 });
  }
}
