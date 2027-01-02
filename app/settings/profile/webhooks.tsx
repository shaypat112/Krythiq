"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { buildAuthHeaders } from "@/app/lib/http";
import { useSettings } from "./context";
import {
  SectionCard,
  Toggle,
  FieldGroup,
  StyledInput,
  GhostButton,
} from "./primitives";

const WEBHOOK_EVENTS = [
  { id: "scan.completed", label: "Scan completed" },
  { id: "scan.failed", label: "Scan failed" },
  { id: "workspace.created", label: "Draft workspace created" },
  { id: "workspace.conflict", label: "Workspace blocked by upstream changes" },
  { id: "workspace.zip_exported", label: "Workspace ZIP exported" },
  { id: "workspace.branch_published", label: "Workspace branch published" },
  { id: "workspace.pull_request_created", label: "Workspace pull request created" },
  { id: "workspace.main_pushed", label: "Workspace pushed to main" },
] as const;

type WebhookActivityEvent = {
  id: string;
  source: string;
  type: string;
  deliveryId: string;
  status: "received" | "processing" | "processed" | "failed";
  attempts: number;
  error: string | null;
  receivedAt: string;
};

function statusClass(status: WebhookActivityEvent["status"]) {
  if (status === "processed") return "text-emerald-600 dark:text-emerald-400";
  if (status === "failed") return "text-red-600 dark:text-red-400";
  if (status === "processing") return "text-amber-600 dark:text-amber-400";
  return "text-muted-foreground";
}

function WebhookActivitySection() {
  const { accessToken, admin } = useSettings();
  const [events, setEvents] = useState<WebhookActivityEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadEvents = useCallback(async () => {
    if (!accessToken || !admin.isAdmin) return;
    setLoading(true);
    setError(null);
    const res = await fetch("/api/webhooks/events?limit=20", {
      headers: buildAuthHeaders(accessToken),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data?.error ?? "Unable to load webhook activity.");
      setEvents([]);
    } else {
      setEvents(Array.isArray(data?.events) ? data.events : []);
    }
    setLoading(false);
  }, [accessToken, admin.isAdmin]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  const retryEvent = async (id: string) => {
    if (!accessToken) return;
    setRetryingId(id);
    setError(null);
    const res = await fetch(`/api/webhooks/events/${encodeURIComponent(id)}/retry`, {
      method: "POST",
      headers: buildAuthHeaders(accessToken),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data?.error ?? "Retry failed.");
    }
    setRetryingId(null);
    await loadEvents();
  };

  return (
    <SectionCard
      title="Webhook activity"
      description="See inbound GitHub, Stripe, and internal events, including failures you can retry."
    >
      {!admin.isAdmin ? (
        <p className="text-sm text-muted-foreground">
          Webhook activity is available to platform administrators.
        </p>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              Recent deliveries and their processing status.
            </p>
            <GhostButton onClick={() => void loadEvents()} disabled={loading}>
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Refresh
            </GhostButton>
          </div>
          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          {events.length === 0 && !loading ? (
            <p className="text-sm text-muted-foreground">No inbound webhook events yet.</p>
          ) : (
            <div className="space-y-2">
              {events.map((event) => (
                <div
                  key={event.id}
                  className="rounded-lg border border-border bg-muted px-4 py-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">
                        {event.type}
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          {event.source}
                        </span>
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {event.deliveryId} · {new Date(event.receivedAt).toLocaleString()} ·{" "}
                        {event.attempts} attempt{event.attempts === 1 ? "" : "s"}
                      </p>
                      {event.error && (
                        <p className="mt-1 text-xs text-red-600 dark:text-red-400">{event.error}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`text-xs font-medium capitalize ${statusClass(event.status)}`}>
                        {event.status}
                      </span>
                      {event.status === "failed" && (
                        <GhostButton
                          onClick={() => void retryEvent(event.id)}
                          disabled={retryingId === event.id}
                        >
                          {retryingId === event.id && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          )}
                          Retry
                        </GhostButton>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </SectionCard>
  );
}

export function WebhooksSection() {
  const { settings, update, accessToken, save, setError, setStatus } = useSettings();
  const [testing, setTesting] = useState(false);

  const testWebhook = async () => {
    if (!accessToken) return;
    setTesting(true);
    setStatus(null);
    setError(null);

    if (!(await save())) { setTesting(false); return; }
    const res = await fetch("/api/settings/test-webhook", {
      method: "POST",
      headers: buildAuthHeaders(accessToken, { "Content-Type": "application/json" }),
      body: JSON.stringify({ webhookUrl: settings.webhookUrl, webhookSecret: settings.webhookSecret }),
    });

    if (res.ok) {
      setStatus("Test event delivered.");
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data?.error ?? "Webhook test failed.");
    }
    setTesting(false);
  };

  const toggleEvent = (id: string, checked: boolean) => {
    const next = checked
      ? [...settings.webhookEvents, id]
      : settings.webhookEvents.filter((x) => x !== id);
    update("webhookEvents", next);
  };

  return (
    <div className="space-y-6">
      <SectionCard
        title="Webhooks"
        description="Push scan and Draft Workspace events to your own infrastructure."
      >
        <Toggle
          label="Enable webhook delivery"
          description="Start sending events to your endpoint."
          checked={settings.webhookEnabled}
          onChange={(v) => update("webhookEnabled", v)}
        />

        <FieldGroup label="Webhook URL">
          <StyledInput
            value={settings.webhookUrl}
            onChange={(e) => update("webhookUrl", e.target.value)}
            placeholder="https://your-server.com/webhook"
          />
        </FieldGroup>

        <FieldGroup label="Signing secret (optional)">
          <StyledInput
            type="password"
            value={settings.webhookSecret}
            onChange={(e) => update("webhookSecret", e.target.value)}
            placeholder="Shared secret used to verify deliveries"
          />
          <p className="mt-2 text-xs text-muted-foreground">Deliveries include an HMAC SHA-256 value in the <code>x-krythiq-signature</code> header when this is set.</p>
        </FieldGroup>

        <FieldGroup label="Events">
          <div className="space-y-2">
            {WEBHOOK_EVENTS.map((evt) => (
              <label
                key={evt.id}
                className="flex cursor-pointer items-center gap-3 rounded-lg border border-border bg-muted px-4 py-3 transition-colors hover:bg-accent"
              >
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 accent-white"
                  checked={settings.webhookEvents.includes(evt.id)}
                  onChange={(e) => toggleEvent(evt.id, e.target.checked)}
                />
                <span className="text-sm text-zinc-200">{evt.label}</span>
              </label>
            ))}
          </div>
        </FieldGroup>

        <div className="pt-2">
          <GhostButton
            onClick={testWebhook}
            disabled={testing || !settings.webhookUrl}
          >
            {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {testing ? "Sending…" : "Send test event"}
          </GhostButton>
        </div>
      </SectionCard>
      <WebhookActivitySection />
    </div>
  );
}
