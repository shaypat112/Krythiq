import "server-only";

import { adminSupabaseFetch } from "./admin";
import { decryptIntegrationCredential, encryptIntegrationCredential } from "./integrationCredentials";
import { logServerError } from "./logger";

type GitHubUser = { login: string };

async function verifyGitHubToken(token: string) {
  return fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "krythiq-github-connection",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  });
}

export async function saveGitHubConnection(userId: string, providerToken: string) {
  const token = providerToken.trim();
  if (!token || token.length > 8192) throw new Error("GitHub returned an invalid access token.");
  const verification = await verifyGitHubToken(token);
  if (!verification.ok) throw new Error(`GitHub OAuth verification failed (${verification.status}).`);
  const user = await verification.json() as GitHubUser;
  const scopes = verification.headers.get("x-oauth-scopes")?.split(",").map((scope) => scope.trim());
  const response = await adminSupabaseFetch("integration_connections?on_conflict=user_id,team_id,provider_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      user_id: userId,
      team_id: null,
      provider_id: "github",
      status: "connected",
      account_label: user.login.slice(0, 200),
      permissions: scopes?.includes("repo") ? ["repository:read", "repository:write", "pull_request:write"] : ["repository:read"],
      expires_at: null,
      credential_encrypted: encryptIntegrationCredential(token),
      credential_hint: token.slice(-4),
      last_sync_at: new Date().toISOString(),
      last_error: null,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!response.ok) throw new Error("GitHub connection storage is unavailable. Apply the latest database migrations.");
  return token;
}

export async function loadGitHubConnection(userId: string) {
  const response = await adminSupabaseFetch(
    `integration_connections?user_id=eq.${encodeURIComponent(userId)}&team_id=is.null&provider_id=eq.github&select=credential_encrypted,expires_at,status&order=updated_at.desc&limit=1`,
  );
  if (!response.ok) throw new Error(`GitHub connection lookup failed (${response.status}).`);
  const [row] = await response.json() as Array<{ credential_encrypted?: string | null; expires_at?: string | null; status: string }>;
  if (!row || !row.credential_encrypted) return { status: "disconnected" } as const;
  if (row.status !== "connected" || (row.expires_at && Date.parse(row.expires_at) <= Date.now())) {
    return { status: "expired" } as const;
  }
  return { status: "connected", token: decryptIntegrationCredential(row.credential_encrypted) } as const;
}

export async function getGitHubConnectionStatus(userId: string) {
  const connection = await loadGitHubConnection(userId);
  if (connection.status !== "connected") return connection.status;

  const response = await verifyGitHubToken(connection.token);
  if (response.status === 401) return "expired";
  if (!response.ok) throw new Error(`GitHub status check failed (${response.status}).`);
  const scopes = response.headers.get("x-oauth-scopes")?.split(",").map((scope) => scope.trim());
  return scopes && !scopes.includes("repo") ? "limited" : "connected";
}

export async function resolveScanGitHubToken(userId: string) {
  try {
    const connection = await loadGitHubConnection(userId);
    return connection.status === "connected" ? connection.token : undefined;
  } catch (error) {
    logServerError("github.scan_connection_lookup_failed", error);
    return undefined;
  }
}

export async function resolveGitHubToken(userId: string, _providerToken?: string | null) {
  // Browser session provider tokens can be stale and must never replace the
  // credential captured by the explicit OAuth callback.
  void _providerToken;
  const stored = await resolveScanGitHubToken(userId);
  if (stored) return stored;
  throw new Error("Reconnect GitHub to continue.");
}
