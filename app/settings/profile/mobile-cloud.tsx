"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Copy, Loader2, Smartphone, Terminal } from "lucide-react";
import { createClient } from "@/app/lib/supabase";
import { fetchWithSession } from "@/app/lib/session-fetch";
import {
  cloudExecCurl,
  cloudExportCommand,
  cloudStatusCurl,
  normalizePairingCode,
  type CloudCommand,
  type CloudTokenPublic,
} from "@/app/lib/cloud-terminal";
import { formatTokens } from "@/app/lib/tokens";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeading } from "@/app/components/PageHeading";

type CloudStatus = {
  connected: boolean;
  origin: string;
  plan: string;
  balance: number;
  tokens: Array<{
    id: string;
    label: string;
    prefix: string;
    lastUsedAt: string | null;
  }>;
};

const CONSOLE_COMMANDS: CloudCommand[] = [
  "status",
  "tokens",
  "scans",
  "whoami",
];

async function copyText(value: string) {
  await navigator.clipboard.writeText(value);
}

export function MobileCloudSection() {
  const supabase = useMemo(() => createClient(), []);
  const [status, setStatus] = useState<CloudStatus | null>(null);
  const [tokens, setTokens] = useState<CloudTokenPublic[]>([]);
  const [label, setLabel] = useState("My phone");
  const [revealed, setRevealed] = useState<string | null>(null);
  const [pairing, setPairing] = useState<{
    code: string;
    expiresAt: string;
  } | null>(null);
  const [pairInput, setPairInput] = useState("");
  const [consoleInput, setConsoleInput] = useState("status");
  const [consoleOutput, setConsoleOutput] = useState(
    "Ready. Run status to check this account.",
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const origin =
    status?.origin ??
    (typeof window === "undefined"
      ? "https://www.krythiq.dev"
      : window.location.origin);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [statusResponse, tokensResponse] = await Promise.all([
        fetchWithSession(supabase, "/api/cloud/connect"),
        fetchWithSession(supabase, "/api/cloud/tokens"),
      ]);
      const [statusPayload, tokensPayload] = await Promise.all([
        statusResponse.json().catch(() => ({})),
        tokensResponse.json().catch(() => ({})),
      ]);
      if (!statusResponse.ok)
        throw new Error(statusPayload.error ?? "Unable to load cloud status.");
      if (!tokensResponse.ok)
        throw new Error(tokensPayload.error ?? "Unable to load cloud tokens.");
      setStatus(statusPayload as CloudStatus);
      setTokens((tokensPayload.tokens ?? []) as CloudTokenPublic[]);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to load Mobile Cloud.",
      );
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    void load();
  }, [load]);

  const markCopied = async (key: string, value: string) => {
    await copyText(value);
    setCopied(key);
    window.setTimeout(
      () => setCopied((current) => (current === key ? null : current)),
      1600,
    );
  };

  const createToken = async () => {
    setBusy("create");
    setError(null);
    try {
      const response = await fetchWithSession(supabase, "/api/cloud/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(payload.error ?? "Unable to create token.");
      setRevealed(payload.token as string);
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to create token.",
      );
    } finally {
      setBusy(null);
    }
  };

  const revokeToken = async (tokenId: string) => {
    setBusy(tokenId);
    setError(null);
    try {
      const response = await fetchWithSession(
        supabase,
        `/api/cloud/tokens?tokenId=${encodeURIComponent(tokenId)}`,
        { method: "DELETE" },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(payload.error ?? "Unable to revoke token.");
      if (revealed) setRevealed(null);
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to revoke token.",
      );
    } finally {
      setBusy(null);
    }
  };

  const createPairing = async () => {
    const active = tokens.find((token) => !token.revokedAt);
    if (!active) {
      setError("Create a token first, then generate a pairing code.");
      return;
    }
    setBusy("pair");
    setError(null);
    try {
      const response = await fetchWithSession(supabase, "/api/cloud/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create", tokenId: active.id }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(payload.error ?? "Unable to create pairing code.");
      setPairing({ code: payload.code, expiresAt: payload.expiresAt });
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to create pairing code.",
      );
    } finally {
      setBusy(null);
    }
  };

  const pairingCode = normalizePairingCode(pairInput);

  const confirmPairing = async () => {
    if (!pairingCode) {
      setError("Enter the 8-character pairing code.");
      return;
    }
    setBusy("confirm");
    setError(null);
    try {
      const response = await fetchWithSession(supabase, "/api/cloud/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: pairingCode }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(payload.error ?? "Unable to confirm pairing.");
      setPairInput("");
      setConsoleOutput(
        `Paired ${payload.token?.label ?? "token"} (${payload.token?.prefix ?? "kry_cloud_"}).`,
      );
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to confirm pairing.",
      );
    } finally {
      setBusy(null);
    }
  };

  const runConsole = async (command = consoleInput) => {
    setBusy("console");
    setError(null);
    try {
      const response = await fetchWithSession(supabase, "/api/terminal/exec", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error ?? "Command failed.");
      setConsoleOutput(JSON.stringify(payload, null, 2));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Command failed.");
    } finally {
      setBusy(null);
    }
  };

  if (loading && !status)
    return (
      <div className="space-y-4">
        <Skeleton className="h-28" />
        <Skeleton className="h-72" />
      </div>
    );

  if (!status) {
    return (
      <div className="space-y-4">
        <PageHeading
          title="Mobile & Cloud Terminal"
          description="Connect this phone and a mobile terminal to your Krythiq Cloud account and Tokens."
        />
        <p
          role="alert"
          className="rounded-xl bg-destructive/10 p-4 text-sm text-destructive"
        >
          {error ?? "Unable to load Mobile Cloud."}
        </p>
        <Button
          className="h-11 w-full sm:w-auto"
          onClick={() => void load()}
          disabled={loading}
        >
          {loading ? <Loader2 className="animate-spin" /> : null}
          Retry
        </Button>
      </div>
    );
  }

  const exportCommand = revealed
    ? cloudExportCommand(revealed)
    : 'export KRYTHIQ_TOKEN="paste-token-here"';
  const statusCommand = cloudStatusCurl(origin);

  return (
    <div className="space-y-6">
      <PageHeading
        title="Mobile & Cloud Terminal"
        description="Connect this phone and a mobile terminal to your Krythiq Cloud account and Tokens."
      />
      {error ? (
        <p
          role="alert"
          className="rounded-xl bg-destructive/10 p-4 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}

      <section className="rounded-2xl border border-border p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm text-muted-foreground">Cloud connection</p>
            <p className="mt-1 text-xl font-semibold">
              {status?.connected ? "Connected" : "Sign in to connect"}
            </p>
          </div>
          <span className="rounded-full border border-border px-3 py-1 text-xs capitalize">
            {status?.plan ?? "free"} plan
          </span>
        </div>
        <p className="mt-4 text-sm text-muted-foreground">Token balance</p>
        <p className="text-2xl font-semibold">
          {status ? formatTokens(status.balance) : "—"}
        </p>
      </section>

      <section className="space-y-4 rounded-2xl border border-border p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <Smartphone className="size-4" />
          <h2 className="font-semibold">Create a terminal token</h2>
        </div>
        <p className="text-sm leading-6 text-muted-foreground">
          The plaintext token is shown once. Krythiq stores only a SHA-256 hash
          and a short prefix.
        </p>
        <label className="block space-y-2 text-sm">
          <span className="font-medium">Label</span>
          <Input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            maxLength={40}
            className="h-11"
          />
        </label>
        <Button
          className="h-11 w-full sm:w-auto"
          onClick={() => void createToken()}
          disabled={busy !== null}
        >
          {busy === "create" ? (
            <Loader2 className="animate-spin" />
          ) : (
            <Terminal />
          )}
          Create token
        </Button>
        {revealed ? (
          <div className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
            <p className="text-sm font-medium">
              Copy this token now. It will not be shown again.
            </p>
            <code className="block break-all text-xs">{revealed}</code>
            <Button
              className="h-11 w-full"
              variant="outline"
              onClick={() => void markCopied("token", revealed)}
            >
              {copied === "token" ? <Check /> : <Copy />}
              {copied === "token" ? "Copied" : "Copy token"}
            </Button>
          </div>
        ) : null}
      </section>

      <section className="space-y-3 rounded-2xl border border-border p-4 sm:p-5">
        <h2 className="font-semibold">Mobile terminal commands</h2>
        <p className="text-sm text-muted-foreground">
          Paste these into iSH, Termux, Blink, or any shell.
        </p>
        {[
          { key: "export", label: "Export token", value: exportCommand },
          { key: "status", label: "Check cloud status", value: statusCommand },
          {
            key: "exec",
            label: "Run a safe command",
            value: cloudExecCurl(origin, "tokens"),
          },
        ].map((item) => (
          <div key={item.key} className="space-y-2 rounded-xl bg-muted/40 p-3">
            <p className="text-xs font-medium text-muted-foreground">
              {item.label}
            </p>
            <code className="block break-all text-xs leading-5">
              {item.value}
            </code>
            <Button
              className="h-11 w-full"
              variant="outline"
              onClick={() => void markCopied(item.key, item.value)}
            >
              {copied === item.key ? <Check /> : <Copy />}
              {copied === item.key ? "Copied" : "Copy"}
            </Button>
          </div>
        ))}
      </section>

      <section className="space-y-3 rounded-2xl border border-border p-4 sm:p-5">
        <h2 className="font-semibold">Quick pairing code</h2>
        <p className="text-sm text-muted-foreground">
          Generate a 10-minute code, then confirm it on this phone.
        </p>
        <Button
          className="h-11 w-full sm:w-auto"
          variant="outline"
          onClick={() => void createPairing()}
          disabled={busy !== null}
        >
          {busy === "pair" ? <Loader2 className="animate-spin" /> : null}
          Generate pairing code
        </Button>
        {pairing ? (
          <div className="rounded-xl bg-muted/40 p-4 text-center">
            <p className="font-mono text-2xl tracking-[0.2em]">
              {pairing.code}
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              Expires {new Date(pairing.expiresAt).toLocaleTimeString()}
            </p>
            <Button
              className="mt-3 h-11 w-full"
              variant="outline"
              onClick={() => void markCopied("pair", pairing.code)}
            >
              {copied === "pair" ? <Check /> : <Copy />}
              Copy code
            </Button>
          </div>
        ) : null}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={pairInput}
            onChange={(event) => setPairInput(event.target.value.toUpperCase())}
            placeholder="ABCD-EFGH"
            className="h-11"
            autoCapitalize="characters"
          />
          <Button
            className="h-11"
            onClick={() => void confirmPairing()}
            disabled={busy !== null || !pairingCode}
          >
            Confirm code
          </Button>
        </div>
      </section>

      <section className="space-y-3 rounded-2xl border border-border p-4 sm:p-5">
        <h2 className="font-semibold">Mobile Cloud Console</h2>
        <p className="text-sm text-muted-foreground">
          Run safe built-in commands from this phone. Arbitrary shell access is
          not available.
        </p>
        <div className="grid grid-cols-2 gap-2">
          {CONSOLE_COMMANDS.map((command) => (
            <Button
              key={command}
              className="h-11 capitalize"
              variant="outline"
              onClick={() => {
                setConsoleInput(command);
                void runConsole(command);
              }}
              disabled={busy !== null}
            >
              {command}
            </Button>
          ))}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={consoleInput}
            onChange={(event) => setConsoleInput(event.target.value)}
            className="h-11 font-mono"
          />
          <Button
            className="h-11"
            onClick={() => void runConsole()}
            disabled={busy !== null}
          >
            {busy === "console" ? <Loader2 className="animate-spin" /> : null}
            Run
          </Button>
        </div>
        <pre className="max-h-64 overflow-auto rounded-xl bg-black/40 p-3 text-xs leading-5">
          {consoleOutput}
        </pre>
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">Your cloud tokens</h2>
        <div className="divide-y divide-border rounded-2xl border border-border">
          {tokens.map((token) => (
            <div
              key={token.id}
              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="font-medium">{token.label}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {token.prefix}… ·{" "}
                  {token.revokedAt
                    ? "Revoked"
                    : token.lastUsedAt
                      ? `Last used ${new Date(token.lastUsedAt).toLocaleString()}`
                      : "Not used yet"}
                </p>
              </div>
              {!token.revokedAt ? (
                <Button
                  className="h-11"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => void revokeToken(token.id)}
                >
                  Revoke
                </Button>
              ) : null}
            </div>
          ))}
          {!tokens.length ? (
            <p className="p-4 text-sm text-muted-foreground">
              No cloud tokens yet. Create a token to pair this phone or a mobile
              terminal.
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );
}
