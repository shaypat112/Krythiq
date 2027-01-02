import "server-only";

import { CLOUD_COMMANDS, type CloudCommand } from "@/app/lib/cloud-terminal";
import { publicAppOrigin } from "@/app/lib/public-origin";
import { recentScansQuery, type ScanHistoryRow } from "@/app/lib/scan-history";
import { adminSupabaseFetch, fetchAuthUserById } from "./admin";
import { listCloudTokens } from "./cloudTerminalStore";
import { getUserPlan } from "./plan-entitlements";
import { loadTokenAccount } from "./tokenLedger";

export async function loadCloudStatus(request: Request, userId: string, auth: { via: string; label: string; prefix: string | null }) {
  const [account, plan, tokens, profileResponse, scansResponse, authUser] = await Promise.all([
    loadTokenAccount(userId),
    getUserPlan(userId),
    listCloudTokens(userId),
    adminSupabaseFetch(`profiles?id=eq.${encodeURIComponent(userId)}&select=username,full_name&limit=1`),
    adminSupabaseFetch(`scan_history?${recentScansQuery(userId, null)}`),
    fetchAuthUserById(userId).catch(() => ({ email: null })),
  ]);
  const profile = profileResponse.ok ? (await profileResponse.json() as Array<{ username: string | null; full_name: string | null }>)[0] : null;
  const scans = scansResponse.ok ? await scansResponse.json() as ScanHistoryRow[] : [];
  const origin = publicAppOrigin(request);
  return {
    connected: true,
    origin,
    via: auth.via,
    credential: { label: auth.label, prefix: auth.prefix },
    plan,
    balance: account.balance,
    profile: {
      username: profile?.username ?? null,
      fullName: profile?.full_name ?? null,
      email: authUser.email ?? null,
    },
    tokens: tokens.filter((token) => !token.revokedAt).map(({ id, label, prefix, lastUsedAt }) => ({ id, label, prefix, lastUsedAt })),
    recentScans: scans.slice(0, 8).map((scan) => ({
      repository: scan.repo,
      severity: scan.severity,
      issues: scan.issues,
      score: scan.score,
      createdAt: scan.created_at,
    })),
    actions: [...CLOUD_COMMANDS],
  };
}

export async function runCloudCommand(
  request: Request,
  userId: string,
  auth: { via: string; label: string; prefix: string | null },
  command: CloudCommand,
  repository: string | null,
) {
  const status = await loadCloudStatus(request, userId, auth);
  if (command === "status") return { command, ...status };
  if (command === "whoami") {
    return { command, connected: true, plan: status.plan, profile: status.profile, credential: status.credential };
  }
  if (command === "tokens") return { command, balance: status.balance, plan: status.plan };
  if (command === "scans") return { command, scans: status.recentScans };
  const repo = repository?.trim() ?? "";
  if (!repo) throw Object.assign(new Error("Provide a GitHub repository such as owner/name."), { status: 400 });
  return {
    command,
    repository: repo,
    startUrl: `${status.origin}/scan?repo=${encodeURIComponent(repo)}`,
    message: "Open this URL while signed in to run the cloud scan. Token charges stay on your Krythiq account.",
  };
}
