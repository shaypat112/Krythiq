import { NextResponse } from "next/server";
import {
  RequestAuthError,
  getSupabaseEnv,
  requireRequestAuth,
  supabaseFetch,
} from "@/app/lib/server/supabaseRest";
import { createNotification } from "@/app/lib/server/notifications";
import { loadGitHubConnection, resolveGitHubToken } from "@/app/lib/server/githubConnection";

import { GitHubReadError } from "@/app/lib/server/github-read";
import { listGitHubRepositories } from "@/app/lib/server/github-repositories";
import { logServerError } from "@/app/lib/server/logger";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const { userId } = await requireVerifiedRequestAuth(request);
    const connection = await loadGitHubConnection(userId);
    if (connection.status !== "connected") {
      return NextResponse.json({ code: "GITHUB_CONNECTION_REQUIRED" }, { status: 409, headers });
    }
    const repos = await listGitHubRepositories(connection.token);
    return NextResponse.json({ repos }, { headers });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ code: "UNAUTHORIZED" }, { status: error.status, headers });
    }
    if (error instanceof GitHubReadError) {
      if (error.status === 401) {
        return NextResponse.json({ code: "GITHUB_CONNECTION_REQUIRED" }, { status: 409, headers });
      }
      if (error.rateLimited) {
        return NextResponse.json({ code: "GITHUB_RATE_LIMIT" }, { status: 429, headers });
      }
    }
    logServerError("github.repository_list_failed", error);
    return NextResponse.json({ code: "GITHUB_REPOSITORIES_UNAVAILABLE" }, { status: 502, headers });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const suppliedProviderToken = body?.providerToken as string | undefined;
    const { accessToken, userId } = requireRequestAuth(request);
    const providerToken = await resolveGitHubToken(userId, suppliedProviderToken);
    const env = getSupabaseEnv();

    const ghRes = await fetch("https://api.github.com/user/repos?per_page=100&sort=full_name", {
      headers: {
        Authorization: `Bearer ${providerToken}`,
        Accept: "application/vnd.github+json",
      },
    });

    if (!ghRes.ok) {
      const text = await ghRes.text();
      return NextResponse.json(
        { error: `GitHub API error: ${text}` },
        { status: ghRes.status }
      );
    }

    const repos = (await ghRes.json()) as Array<{
      id: number;
      full_name: string;
      private: boolean;
    }>;

    // GitHub paginates at 100. Follow Link headers so larger accounts do not
    // randomly lose repositories from the local connection list.
    let next = ghRes.headers.get("link")?.match(/<([^>]+)>; rel="next"/)?.[1] ?? null;
    while (next) {
      const page = await fetch(next, { headers: { Authorization: `Bearer ${providerToken}`, Accept: "application/vnd.github+json" } });
      if (!page.ok) break;
      repos.push(...await page.json() as typeof repos);
      next = page.headers.get("link")?.match(/<([^>]+)>; rel="next"/)?.[1] ?? null;
    }

    const payload = repos.map((repo) => ({
      user_id: userId,
      full_name: repo.full_name,
      private: repo.private,
      last_scanned_at: null,
    }));

    const profileUpsertRes = await supabaseFetch(env, "profiles", {
      method: "POST",
      accessToken,
      headers: {
        Prefer: "resolution=merge-duplicates",
      },
      body: JSON.stringify({
        id: userId,
        updated_at: new Date().toISOString(),
      }),
    });

    if (!profileUpsertRes.ok) {
      const text = await profileUpsertRes.text();
      return NextResponse.json(
        { error: `Failed to ensure profile: ${text}` },
        { status: 500 }
      );
    }

    const deleteRes = await supabaseFetch(
      env,
      `connected_repos?user_id=eq.${userId}`,
      {
        method: "DELETE",
        accessToken,
      },
    );

    if (!deleteRes.ok) {
      const text = await deleteRes.text();
      return NextResponse.json(
        { error: `Failed to clear repos: ${text}` },
        { status: 500 }
      );
    }

    const insertRes = await supabaseFetch(env, "connected_repos", {
      method: "POST",
      accessToken,
      headers: {
        Prefer: "return=representation",
      },
      body: JSON.stringify(payload),
    });

    if (!insertRes.ok) {
      const text = await insertRes.text();
      return NextResponse.json(
        { error: `Failed to store repos: ${text}` },
        { status: 500 }
      );
    }

    const stored = await insertRes.json();
    await createNotification({ env, accessToken, userId, type: "repository.synced", data: { repository_count: stored.length, message: `${stored.length} GitHub ${stored.length === 1 ? "repository is" : "repositories are"} connected to Krythiq.` } }).catch(() => undefined);
    return NextResponse.json({ repos: stored });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to fetch repositories from GitHub." }, { status: 502 });
  }
}
