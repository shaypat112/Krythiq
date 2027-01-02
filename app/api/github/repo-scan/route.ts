import { NextResponse } from "next/server";
import {
  extractSelectedTeamId,
  RequestAuthError,
  getSupabaseEnv,
  supabaseFetch,
} from "@/app/lib/server/supabaseRest";
import { deliverWebhooks } from "@/app/lib/server/webhooks";
import { logActivity } from "@/app/lib/server/activity";
import { createNotification } from "@/app/lib/server/notifications";
import { purgeUserData } from "@/app/lib/server/retention";
import { aiScanner } from "@/app/services/aiScanner";
import { runPaidAiAction } from "@/app/lib/server/tokenLedger";
import { readScanTier, scanTierCatalog } from "@/app/lib/tokens";
import { resolveScanGitHubToken } from "@/app/lib/server/githubConnection";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";
import { normalizeGitHubRepository } from "@/app/lib/github-repository";

export const runtime = "nodejs";

type ErrorWithStatus = Error & { status?: number };
async function executeScan(request: Request) {
  const body = await request.json();
  const repoInput = typeof body?.repo === "string" ? body.repo : "";
  const normalizedRepo = normalizeGitHubRepository(repoInput);
  const repoFullName = normalizedRepo?.replace("https://github.com/", "") ?? "";
  const { accessToken, userId } = await requireVerifiedRequestAuth(request);
  const providerToken = await resolveScanGitHubToken(userId);
  const repoForFailure = repoFullName;
  const authForFailure = { accessToken, userId };
  const selectedTeamId = extractSelectedTeamId(request);

  if (!repoFullName) {
    return NextResponse.json({ error: "Enter a valid GitHub repository." }, { status: 400 });
  }

  const mistralKey = process.env.MISTRAL_API_KEY;

  if (!mistralKey) {
    return NextResponse.json(
      { error: "AI scanning is temporarily unavailable." },
      { status: 503 },
    );
  }

  try {
    const supabaseEnv = getSupabaseEnv();

    // Use AI-enhanced scanner
    const scanResult = await aiScanner.scanRepository(
      `https://github.com/${repoFullName}`,
      providerToken,
      { useAI: true, model: "mistral-large-latest" },
    );

    const findings = scanResult.findings;
    const aiAnalysis = scanResult.aiAnalysis;
    const summary = scanResult.summary;
    const systemDesign = scanResult.systemDesign;

    const highestSeverity =
      findings.find((item) => item.severity === "critical")?.severity ??
      findings.find((item) => item.severity === "high")?.severity ??
      findings.find((item) => item.severity === "medium")?.severity ??
      findings.find((item) => item.severity === "low")?.severity ??
      "low";
    const score =
      findings.length > 0
        ? Math.round(
            findings.reduce((sum, item) => sum + item.score, 0) /
              findings.length,
          )
        : 0;

    // Generate AI summary using the enhanced scanner
    const aiSummary = await aiScanner.generateAISummary(
      findings,
      `Repository: ${repoFullName}\nTotal Files: ${summary.totalFiles}\nLanguages: TypeScript, JavaScript`,
      "mistral-large-latest",
    );

    const severity = highestSeverity;
    const issues = findings.length;

    const now = new Date().toISOString();

    const payload = {
      user_id: userId,
      repo_id: null,
      repo: repoFullName,
      severity,
      issues,
      score,
      findings: {
        ai_summary: aiSummary || "AI scan completed.",
        list: findings,
        ai_analysis: aiAnalysis,
        scan_summary: summary,
        profile: scanResult.profile,
        systemDesign,
        team_id: selectedTeamId,
      },
      created_at: now,
    };

    const insertRes = await supabaseFetch(supabaseEnv, "scan_history", {
      method: "POST",
      accessToken,
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(payload),
    });

    if (!insertRes.ok) {
      return NextResponse.json({ error: "Unable to store scan results." }, { status: 500 });
    }

    const inserted = await insertRes.json();

    const updateRepoRes = await supabaseFetch(
      supabaseEnv,
      `connected_repos?user_id=eq.${userId}&full_name=eq.${encodeURIComponent(repoFullName)}`,
      {
        method: "PATCH",
        accessToken,
        body: JSON.stringify({ last_scanned_at: now }),
      },
    );

    if (!updateRepoRes.ok) {
      return NextResponse.json({ error: "Failed to update repository scan time." }, { status: 500 });
    }

    await logActivity(supabaseEnv, accessToken, {
      actor_id: userId,
      action: "scan.completed",
      target_type: "repository",
      target_id: null,
      meta: { repo_url: repoFullName },
    });

    await deliverWebhooks(supabaseEnv, accessToken, {
      userId,
      event: "scan.completed",
      teamId: selectedTeamId,
      payload: {
        scan_id: inserted?.[0]?.id ?? null,
        repo_url: repoFullName,
        severity,
        score,
        total_findings: issues,
        findings,
      },
    });

    await createNotification({
      env: supabaseEnv,
      accessToken,
      userId,
      type: "scan.completed",
      teamId: selectedTeamId,
      data: {
        repo_name: repoFullName,
        repo_url: repoFullName,
        severity,
        issues,
        score,
      },
    });

    await purgeUserData({
      env: supabaseEnv,
      accessToken,
      userId,
      days: 30,
    });

    return NextResponse.json({
      summary: aiSummary || "AI scan completed.",
      severity,
      score,
      issues,
      aiAnalysis,
      scanSummary: summary,
      systemDesign,
      scan: inserted?.[0] ?? null,
      findings,
    });
  } catch (err: unknown) {
    if (err instanceof RequestAuthError) {
      return NextResponse.json({ error: err.status === 403 ? err.message : "Unauthorized" }, { status: err.status });
    }
    const error = err as ErrorWithStatus;
    const status = Number(error?.status ?? 0);
    const message = String(error?.message ?? "Scan failed.");
    if (repoForFailure && authForFailure) {
      try {
        await deliverWebhooks(getSupabaseEnv(), authForFailure.accessToken, {
          userId: authForFailure.userId,
          event: "scan.failed",
          payload: { repo_url: repoForFailure, error: message },
        });
      } catch {
        // Preserve the original scan error when webhook delivery fails.
      }
    }
    if (status === 409 || message.includes("repository is empty")) {
      return NextResponse.json(
        {
          error: "GitHub repository is empty. Add at least one commit to scan.",
        },
        { status: 409 },
      );
    }
    if (
      message.includes("authorization is required")
    ) {
      return NextResponse.json(
        { error: message },
        { status: 403 },
      );
    }
    return NextResponse.json({ error: "Repository scan failed." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const body = await request.clone().json().catch(() => ({}));
  const scanTier = readScanTier(body?.scanTier) ?? "mid";
  return runPaidAiAction(request, scanTierCatalog[scanTier].action, async () => {
    const response = await executeScan(request);
    const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
      throw new Error(typeof payload.error === "string" ? payload.error : "Repository scan failed.");
    }
    return payload;
  });
}
