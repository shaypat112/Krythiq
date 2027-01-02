import { NextResponse } from "next/server";
import {
  RequestAuthError,
  getSupabaseEnv,
  supabaseFetch,
} from "@/app/lib/server/supabaseRest";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";
import { validatePublicHttpsUrl } from "@/app/lib/server/outboundRequests";
import { apiPlanCatalog, normalizeApiLimits, planFromPriceId } from "@/app/lib/api-rate-limits";
import { normalizeAiSettings } from "@/app/lib/ai-settings";
import { normalizeDisplayName, normalizeHttpsAvatarUrl, normalizeUsername } from "@/app/lib/public-origin";
import {
  preserveCloudSecretsFromCurrent,
  stripCloudSecretsFromSettings,
  withUserSettingsLock,
} from "@/app/lib/server/cloudTerminalStore";

export const runtime = "nodejs";

type SettingsPayload = Record<string, unknown> & {
  fullName?: string | null;
  username?: string | null;
  avatarUrl?: string | null;
  webhookEnabled?: boolean;
  webhookUrl?: string | null;
  webhookSecret?: string | null;
  webhookEvents?: string[];
  emailNotifications?: boolean;
  scanDepth?: number;
  ignoredPaths?: string;
  apiRequestsPerMinute?: number;
  expensiveRequestsPerMinute?: number;
  professionalHeadline?: string;
  companyName?: string;
  roleTitle?: string;
  companySize?: string;
  communityServerName?: string;
};

type SettingsRow = {
  data?: Record<string, unknown>;
};

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const settings = body?.settings as SettingsPayload | undefined;
    const { accessToken, userId } = await requireVerifiedRequestAuth(request);

    if (!settings) {
      return NextResponse.json({ error: "Missing settings." }, { status: 400 });
    }

    const env = getSupabaseEnv();
    const billingRes = await supabaseFetch(
      env,
      `billing_customers?user_id=eq.${userId}&select=price_id,status&limit=1`,
      { accessToken },
    );
    const billingRows = billingRes.ok ? await billingRes.json() : [];
    const billing = billingRows?.[0] as { price_id?: string | null; status?: string | null } | undefined;
    const apiPlan = billing?.status === "active" || billing?.status === "trialing"
      ? planFromPriceId(billing?.price_id)
      : "free";
    const planMaximum = apiPlanCatalog[apiPlan].limits;
    if (
      Number(settings.apiRequestsPerMinute) > planMaximum.apiRequestsPerMinute ||
      Number(settings.expensiveRequestsPerMinute) > planMaximum.expensiveRequestsPerMinute
    ) {
      return NextResponse.json({ error: `Requested limits exceed the ${apiPlanCatalog[apiPlan].name} plan.` }, { status: 400 });
    }
    const apiLimits = normalizeApiLimits(settings, apiPlan);
    const aiSettings = normalizeAiSettings(settings);
    const username = settings.username == null || settings.username === ""
      ? null
      : normalizeUsername(settings.username);
    if (settings.username && !username) {
      return NextResponse.json({ error: "Username must be 3-32 letters, numbers, or underscores." }, { status: 400 });
    }
    const avatarUrl = settings.avatarUrl ? normalizeHttpsAvatarUrl(settings.avatarUrl) : null;
    if (settings.avatarUrl && !avatarUrl) {
      return NextResponse.json({ error: "Avatar URL must be a public HTTPS address." }, { status: 400 });
    }

    const profilePayload = {
      id: userId,
      updated_at: new Date().toISOString(),
      full_name: normalizeDisplayName(settings.fullName, 200),
      username,
      avatar_url: avatarUrl,
    };

    const profileUpsertRes = await supabaseFetch(env, "profiles", {
      method: "POST",
      accessToken,
      headers: {
        Prefer: "resolution=merge-duplicates",
      },
      body: JSON.stringify(profilePayload),
    });

    if (!profileUpsertRes.ok) {
      return NextResponse.json({ error: "Unable to save profile." }, { status: 500 });
    }

    const validatedWebhookUrl = settings.webhookEnabled
      ? await validatePublicHttpsUrl(settings.webhookUrl)
      : null;

    const allowedEvents = new Set([
      "scan.completed",
      "scan.failed",
      "workspace.created",
      "workspace.conflict",
      "workspace.zip_exported",
      "workspace.branch_published",
      "workspace.pull_request_created",
      "workspace.main_pushed",
    ]);
    const events = Array.isArray(settings.webhookEvents)
      ? settings.webhookEvents.filter((event): event is string => allowedEvents.has(event))
      : [];
    const webhookSecret = typeof settings.webhookSecret === "string"
      ? settings.webhookSecret.trim().slice(0, 256)
      : "";

    const normalized = {
      emailNotifications: settings.emailNotifications !== false,
      scanDepth: Number.isFinite(Number(settings.scanDepth)) ? Math.min(5, Math.max(1, Math.round(Number(settings.scanDepth)))) : 3,
      ignoredPaths: typeof settings.ignoredPaths === "string" ? settings.ignoredPaths.slice(0, 4000) : "",
      professionalHeadline: typeof settings.professionalHeadline === "string" ? settings.professionalHeadline.trim().slice(0, 160) : "",
      companyName: typeof settings.companyName === "string" ? settings.companyName.trim().slice(0, 200) : "",
      roleTitle: typeof settings.roleTitle === "string" ? settings.roleTitle.trim().slice(0, 120) : "",
      companySize: ["", "solo", "2-10", "11-50", "51-200", "201+"].includes(settings.companySize ?? "") ? settings.companySize ?? "" : "",
      communityServerName: typeof settings.communityServerName === "string" ? settings.communityServerName.trim().slice(0, 200) : "",
      retentionDays: 30,
      ...apiLimits,
      ...aiSettings,
    };

    let savedData: SettingsRow | Record<string, unknown> | null = null;
    try {
      savedData = await withUserSettingsLock(userId, async () => {
        for (let attempt = 0; attempt < 8; attempt += 1) {
          const loadRes = await supabaseFetch(
            env,
            `user_settings?user_id=eq.${userId}&select=data,updated_at&limit=1`,
            { accessToken },
          );
          const loadBody = await loadRes.text();
          if (!loadRes.ok) {
            if (/could not find the 'data' column|column .*data/i.test(loadBody)) {
              const legacyRes = await supabaseFetch(env, "user_settings", {
                method: "POST",
                accessToken,
                headers: {
                  Prefer: "resolution=merge-duplicates,return=representation",
                },
                body: JSON.stringify({
                  user_id: userId,
                  email_alerts: settings.emailNotifications ?? true,
                  scan_depth: settings.scanDepth ?? 3,
                  ignored_paths: settings.ignoredPaths ?? "",
                  updated_at: new Date().toISOString(),
                }),
              });
              if (!legacyRes.ok) throw new Error("Unable to save settings.");
              const legacyRows = await legacyRes.json();
              return legacyRows?.[0] ?? null;
            }
            throw new Error("Unable to load settings.");
          }

          const rows = loadBody ? JSON.parse(loadBody) as Array<{ data?: Record<string, unknown>; updated_at?: string | null }> : [];
          const current = rows[0];
          const currentData = current?.data && typeof current.data === "object" ? current.data : {};
          const data = preserveCloudSecretsFromCurrent(normalized, currentData);
          const updatedAt = new Date().toISOString();

          if (!current) {
            const insertRes = await supabaseFetch(env, "user_settings", {
              method: "POST",
              accessToken,
              headers: { Prefer: "return=representation" },
              body: JSON.stringify({ user_id: userId, data, updated_at: updatedAt }),
            });
            if (insertRes.status === 409) continue;
            if (!insertRes.ok) throw new Error("Unable to save settings.");
            const inserted = await insertRes.json();
            return inserted?.[0] ?? { data };
          }

          const updatedFilter = typeof current.updated_at === "string"
            ? `updated_at=eq.${encodeURIComponent(current.updated_at)}`
            : "updated_at=is.null";
          const patchRes = await supabaseFetch(
            env,
            `user_settings?user_id=eq.${userId}&${updatedFilter}`,
            {
              method: "PATCH",
              accessToken,
              headers: { Prefer: "return=representation" },
              body: JSON.stringify({ data, updated_at: updatedAt }),
            },
          );
          if (!patchRes.ok) throw new Error("Unable to save settings.");
          const patched = await patchRes.json();
          if (Array.isArray(patched) && patched[0]) return patched[0];
        }
        throw new Error("Unable to save settings.");
      });
    } catch {
      return NextResponse.json({ error: "Unable to save settings." }, { status: 503 });
    }

    const webhookPayload = {
      user_id: userId,
      url: validatedWebhookUrl ?? "https://invalid.local/disabled",
      enabled: Boolean(settings.webhookEnabled) && Boolean(validatedWebhookUrl),
      events: events.length > 0 ? events : ["scan.completed"],
      secret: webhookSecret || null,
      updated_at: new Date().toISOString(),
    };

    const webhookRes = await supabaseFetch(env, "webhook_endpoints?on_conflict=user_id", {
      method: "POST",
      accessToken,
      headers: {
        Prefer: "resolution=merge-duplicates,return=representation",
      },
      body: JSON.stringify(webhookPayload),
    });

    if (!webhookRes.ok) {
      return NextResponse.json({ error: "Unable to save webhook settings." }, { status: 500 });
    }

    const savedSettings = savedData && "data" in savedData && savedData.data && typeof savedData.data === "object"
      ? stripCloudSecretsFromSettings(savedData.data as Record<string, unknown>)
      : normalized;
    return NextResponse.json({ settings: savedSettings });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: error.status === 403 ? error.message : "Unauthorized" }, { status: error.status });
    }
    if (error instanceof Error && (error.message.includes("Webhook URL") || error.message === "Invalid webhook URL.")) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Unexpected server error." }, { status: 500 });
  }
}
