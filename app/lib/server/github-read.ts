import { logServerInfo } from "./logger";

export class GitHubReadError extends Error {
  constructor(readonly status: number, readonly rateLimited: boolean) {
    super(rateLimited ? "GitHub rate limit reached." : `GitHub API request failed (${status}).`);
    this.name = "GitHubReadError";
  }
}

export async function readGitHubResponse(endpoint: string, token?: string): Promise<Response> {
  // GitHub's compare endpoint uses three dots between two refs. Keep rejecting
  // traversal everywhere else, including inside either ref.
  const comparable = /^\/repos\/([\w-]+)\/([\w.-]+)\/compare\/([^/]+)\.\.\.([^/]+)$/.exec(endpoint);
  const safeComparison = comparable && comparable.slice(1).every((part) => !part.includes(".."));
  if (!endpoint.startsWith("/") || endpoint.includes("://") || (endpoint.includes("..") && !safeComparison)) {
    throw new GitHubReadError(400, false);
  }
  const response = await fetch(`https://api.github.com${endpoint}`, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "krythiq",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (response.ok) return response;

  const body = response.status === 403 ? await response.json().catch(() => null) : null;
  const rateLimited = response.status === 429 || (response.status === 403 && (
    response.headers.get("x-ratelimit-remaining") === "0" ||
    response.headers.has("retry-after") ||
    /rate limit|abuse detection/i.test(body?.message ?? "")
  ));
  logServerInfo("github.read_failed", {
    status: response.status,
    authenticated: Boolean(token),
    rateLimited,
    requestId: response.headers.get("x-github-request-id"),
  });
  throw new GitHubReadError(response.status, rateLimited);
}

export async function readGitHub<T>(endpoint: string, token?: string): Promise<T> {
  const response = await readGitHubResponse(endpoint, token);
  return response.json() as Promise<T>;
}

export function canRetryGitHubPublicly(error: unknown) {
  return error instanceof GitHubReadError &&
    (error.rateLimited || [401, 403, 404].includes(error.status));
}
