import { NextResponse } from "next/server";
import {
  RequestAuthError,
  getSupabaseEnv,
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
    const { accessToken, userId } = await requireVerifiedRequestAuth(request);
    const providerToken = await resolveGitHubToken(userId, suppliedProviderToken);
    const env = getSupabaseEnv();

    const ghRes = await fetch("https://api.github.com/user/repos?per_page=100&sort=full_name", {
      headers: {
        Authorization: `Bearer ${providerToken}`,
        Accept: "application/vnd.github+json",
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });

    if (!ghRes.ok) {
      return NextResponse.json(
        { error: "Unable to fetch repositories from GitHub." },
        { status: ghRes.status === 401 ? 409 : 502 }
      );
    }

    const repos = (await ghRes.json()) as Array<{
      id: number;
      full_name: string;
      private: boolean;
    }>;

    // GitHub paginates at 100. Follow Link headers so larger accounts do not
    // randomly lose repositories from the local connection list.
    let next = githubNextPage(ghRes.headers.get("link"));
    for (let pageNumber = 0; next && pageNumber < 20; pageNumber++) {
      const page = await fetch(next, {
        headers: { Authorization: `Bearer ${providerToken}`, Accept: "application/vnd.github+json" },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      if (!page.ok) break;
      repos.push(...await page.json() as typeof repos);
      next = githubNextPage(page.headers.get("link"));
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
      return NextResponse.json({ error: "Failed to ensure profile." }, { status: 500 });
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
      return NextResponse.json({ error: "Failed to clear repositories." }, { status: 500 });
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
      return NextResponse.json({ error: "Failed to store repositories." }, { status: 500 });
    }

    const stored = await insertRes.json();
    await createNotification({ env, accessToken, userId, type: "repository.synced", data: { repository_count: stored.length, message: `${stored.length} GitHub ${stored.length === 1 ? "repository is" : "repositories are"} connected to Krythiq.` } }).catch(() => undefined);
    return NextResponse.json({ repos: stored });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: "Unable to fetch repositories from GitHub." }, { status: 502 });
  }
}

function githubNextPage(linkHeader: string | null) {
  const next = linkHeader?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
  if (!next) return null;
  try {
    const url = new URL(next);
    return url.origin === "https://api.github.com" ? url.toString() : null;
  } catch {
    return null;
  }
}
