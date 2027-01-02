export const CLOUD_TOKEN_PREFIX = "kry_cloud_";
export const CLOUD_TOKEN_PATTERN = /^kry_cloud_[A-Za-z0-9_-]{43}$/;
export const CLOUD_PAIRING_PATTERN = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
export const CLOUD_COMMANDS = ["status", "tokens", "scans", "whoami", "scan"] as const;
export const CLOUD_TOKEN_LIMIT = 8;
export const CLOUD_LABEL_MAX = 40;
export const CLOUD_SETTINGS_TOKENS_KEY = "cloudTerminalTokens";
export const CLOUD_SETTINGS_PAIRING_KEY = "cloudTerminalPairing";

export type CloudCommand = (typeof CLOUD_COMMANDS)[number];

export type CloudTokenPublic = {
  id: string;
  label: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

export function isCloudToken(value: string) {
  return CLOUD_TOKEN_PATTERN.test(value);
}

export function isCloudCommand(value: string): value is CloudCommand {
  return (CLOUD_COMMANDS as readonly string[]).includes(value);
}

export function normalizeCloudLabel(value: unknown) {
  if (typeof value !== "string") return null;
  const label = value.trim().replace(/\s+/g, " ").slice(0, CLOUD_LABEL_MAX);
  return label.length >= 1 ? label : null;
}

export function normalizePairingCode(value: unknown) {
  if (typeof value !== "string") return null;
  const compact = value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (compact.length !== 8) return null;
  const formatted = `${compact.slice(0, 4)}-${compact.slice(4)}`;
  return CLOUD_PAIRING_PATTERN.test(formatted) ? formatted : null;
}

export function cloudExportCommand(token: string) {
  return `export KRYTHIQ_TOKEN="${token}"`;
}

export function cloudStatusCurl(origin: string) {
  return `curl -sS -H "Authorization: Bearer $KRYTHIQ_TOKEN" ${origin.replace(/\/$/, "")}/api/cloud/connect`;
}

export function cloudExecCurl(origin: string, command: CloudCommand = "status") {
  return `curl -sS -X POST -H "Authorization: Bearer $KRYTHIQ_TOKEN" -H "Content-Type: application/json" -d '{"command":"${command}"}' ${origin.replace(/\/$/, "")}/api/terminal/exec`;
}

export function parseCloudCommand(value: unknown): { command: CloudCommand; repository: string | null } | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const [rawCommand, ...rest] = trimmed.split(/\s+/);
  const command = rawCommand.toLowerCase();
  if (!isCloudCommand(command)) return null;
  const repository = rest.join(" ").trim() || null;
  if (command === "scan") {
    if (!repository || repository.length > 300) return null;
    return { command, repository };
  }
  if (repository) return null;
  return { command, repository: null };
}
