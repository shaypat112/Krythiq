import "server-only";

/*
  Preferred tables (apply the SQL in README.md; schema files are gitignored):
  cloud_terminal_tokens and cloud_terminal_pairings, with RLS enabled and
  service-role-only access.

  If those tables are absent, hashed tokens are stored in user_settings.data
  under server-only keys and stripped from settings load/save responses.
  Fallback writes use per-user serialization plus compare-and-swap on
  updated_at so concurrent settings saves cannot drop or revive tokens.
*/

import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  CLOUD_SETTINGS_PAIRING_KEY,
  CLOUD_SETTINGS_TOKENS_KEY,
  CLOUD_TOKEN_LIMIT,
  CLOUD_TOKEN_PREFIX,
  type CloudTokenPublic,
} from "@/app/lib/cloud-terminal";
import { adminSupabaseFetch } from "./admin";
import { logServerWarn } from "./logger";

export const hashCloudSecret = (value: string) => createHash("sha256").update(value).digest("hex");
export const createCloudSecret = () => `${CLOUD_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
export const cloudTokenPrefix = (token: string) => token.slice(0, 16);

const PAIRING_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const SETTINGS_WRITE_ATTEMPTS = 8;
const CLOUD_STORE_TIMEOUT_MS = 15_000;

function cloudAdminFetch(path: string, init: RequestInit = {}) {
  return adminSupabaseFetch(path, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(CLOUD_STORE_TIMEOUT_MS),
  });
}

export function createPairingCode() {
  const bytes = randomBytes(8);
  let compact = "";
  for (const byte of bytes) compact += PAIRING_ALPHABET[byte % PAIRING_ALPHABET.length];
  return `${compact.slice(0, 4)}-${compact.slice(4)}`;
}

type TokenRow = {
  id: string;
  user_id: string;
  label: string;
  token_prefix: string;
  token_hash: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

type PairingRow = {
  user_id: string;
  token_id: string;
  code_hash: string;
  expires_at: string;
  consumed_at: string | null;
};

type SettingsBlob = Record<string, unknown> & {
  [CLOUD_SETTINGS_TOKENS_KEY]?: TokenRow[];
  [CLOUD_SETTINGS_PAIRING_KEY]?: PairingRow | null;
};

type SettingsSnapshot = {
  exists: boolean;
  data: SettingsBlob;
  updatedAt: string | null;
};

export type CloudTerminalStorageMode = "unknown" | "tables" | "fallback";

let cloudTerminalStorageMode: CloudTerminalStorageMode = "unknown";
const userSettingsLocks = new Map<string, Promise<void>>();

function hashesEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function publicToken(row: TokenRow): CloudTokenPublic {
  return {
    id: row.id,
    label: row.label,
    prefix: row.token_prefix,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  };
}

function tableMissing(status: number, body: string) {
  return status === 404 || /could not find the table|schema cache|does not exist/i.test(body);
}

function noteCloudTerminalStorage(missing: boolean) {
  cloudTerminalStorageMode = missing ? "fallback" : "tables";
  if (missing) {
    logServerWarn("cloud.terminal.storage_fallback", {
      storageMode: "fallback",
      tables: "cloud_terminal_tokens,cloud_terminal_pairings",
    });
  }
}

export function getCloudTerminalStorageMode(): CloudTerminalStorageMode {
  return cloudTerminalStorageMode;
}

async function readTable(path: string) {
  const response = await cloudAdminFetch(path, { cache: "no-store" });
  const body = await response.text();
  if (!response.ok && tableMissing(response.status, body)) {
    noteCloudTerminalStorage(true);
    return { missing: true as const, rows: [] as never[] };
  }
  if (!response.ok) throw new Error("Cloud token storage is unavailable.");
  noteCloudTerminalStorage(false);
  return { missing: false as const, rows: body ? JSON.parse(body) : [] };
}

async function writeTable(path: string, init: RequestInit) {
  const response = await cloudAdminFetch(path, init);
  const body = await response.text();
  if (!response.ok && tableMissing(response.status, body)) {
    noteCloudTerminalStorage(true);
    return { missing: true as const, rows: [] as never[] };
  }
  if (!response.ok) throw new Error("Cloud token storage is unavailable.");
  noteCloudTerminalStorage(false);
  return { missing: false as const, rows: body ? JSON.parse(body) : [] };
}

export async function withUserSettingsLock<T>(userId: string, run: () => Promise<T>): Promise<T> {
  const previous = userSettingsLocks.get(userId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const current = previous.then(() => gate);
  userSettingsLocks.set(userId, current);
  await previous;
  try {
    return await run();
  } finally {
    release();
    if (userSettingsLocks.get(userId) === current) userSettingsLocks.delete(userId);
  }
}

async function loadSettingsSnapshot(userId: string): Promise<SettingsSnapshot> {
  const response = await cloudAdminFetch(
    `user_settings?user_id=eq.${encodeURIComponent(userId)}&select=data,updated_at&limit=1`,
    { cache: "no-store" },
  );
  if (!response.ok) throw new Error("Unable to load cloud token settings.");
  const rows = await response.json() as Array<{ data?: SettingsBlob; updated_at?: string | null }>;
  const row = rows[0];
  if (!row) return { exists: false, data: {}, updatedAt: null };
  return {
    exists: true,
    data: row.data && typeof row.data === "object" ? row.data : {},
    updatedAt: typeof row.updated_at === "string" ? row.updated_at : null,
  };
}

function nextUpdatedAt(previous: string | null) {
  const now = Date.now();
  const previousMs = previous ? Date.parse(previous) : Number.NaN;
  const stamp = Number.isFinite(previousMs) ? Math.max(now, previousMs + 1) : now;
  return new Date(stamp).toISOString();
}

function isWriteConflict(status: number, body: string) {
  return status === 409 || /duplicate|unique|conflict/i.test(body);
}

async function casSaveSettingsBlob(userId: string, data: SettingsBlob, snapshot: SettingsSnapshot) {
  const updatedAt = nextUpdatedAt(snapshot.updatedAt);
  if (!snapshot.exists) {
    const response = await cloudAdminFetch("user_settings", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ user_id: userId, data, updated_at: updatedAt }),
    });
    const body = await response.text();
    if (!response.ok && isWriteConflict(response.status, body)) return false;
    if (!response.ok) throw new Error("Unable to save cloud token settings.");
    return true;
  }

  const updatedFilter = snapshot.updatedAt
    ? `updated_at=eq.${encodeURIComponent(snapshot.updatedAt)}`
    : "updated_at=is.null";
  const response = await cloudAdminFetch(
    `user_settings?user_id=eq.${encodeURIComponent(userId)}&${updatedFilter}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ data, updated_at: updatedAt }),
    },
  );
  if (!response.ok) throw new Error("Unable to save cloud token settings.");
  const rows = await response.json() as unknown;
  return Array.isArray(rows) && rows.length > 0;
}

async function mutateSettingsBlob<T>(
  userId: string,
  mutate: (blob: SettingsBlob) => { blob: SettingsBlob; result: T } | null,
): Promise<T | null> {
  return withUserSettingsLock(userId, async () => {
    for (let attempt = 0; attempt < SETTINGS_WRITE_ATTEMPTS; attempt += 1) {
      const snapshot = await loadSettingsSnapshot(userId);
      const current = structuredClone(snapshot.data);
      const mutated = mutate(current);
      if (!mutated) return null;
      if (await casSaveSettingsBlob(userId, mutated.blob, snapshot)) return mutated.result;
    }
    throw new Error("Unable to save cloud token settings.");
  });
}

function settingsTokens(blob: SettingsBlob): TokenRow[] {
  return Array.isArray(blob[CLOUD_SETTINGS_TOKENS_KEY]) ? blob[CLOUD_SETTINGS_TOKENS_KEY] as TokenRow[] : [];
}

function mergePreservedCloudSecrets(nextData: Record<string, unknown>, current: SettingsBlob): SettingsBlob {
  return {
    ...stripCloudSecretsFromSettings(nextData),
    ...(current[CLOUD_SETTINGS_TOKENS_KEY] ? { [CLOUD_SETTINGS_TOKENS_KEY]: current[CLOUD_SETTINGS_TOKENS_KEY] } : {}),
    ...(current[CLOUD_SETTINGS_PAIRING_KEY] ? { [CLOUD_SETTINGS_PAIRING_KEY]: current[CLOUD_SETTINGS_PAIRING_KEY] } : {}),
  };
}

export async function listCloudTokens(userId: string) {
  const table = await readTable(`cloud_terminal_tokens?user_id=eq.${encodeURIComponent(userId)}&select=id,user_id,label,token_prefix,token_hash,created_at,last_used_at,revoked_at&order=created_at.desc`);
  const rows = table.missing ? settingsTokens((await loadSettingsSnapshot(userId)).data) : table.rows as TokenRow[];
  return rows.map(publicToken);
}

export async function createCloudToken(userId: string, label: string) {
  const existing = await listCloudTokens(userId);
  if (existing.filter((token) => !token.revokedAt).length >= CLOUD_TOKEN_LIMIT) {
    throw Object.assign(new Error("Revoke an unused token before creating another."), { status: 409 });
  }
  const token = createCloudSecret();
  const row: TokenRow = {
    id: randomUUID(),
    user_id: userId,
    label,
    token_prefix: cloudTokenPrefix(token),
    token_hash: hashCloudSecret(token),
    created_at: new Date().toISOString(),
    last_used_at: null,
    revoked_at: null,
  };
  const table = await writeTable("cloud_terminal_tokens", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify(row),
  });
  if (table.missing) {
    await mutateSettingsBlob(userId, (blob) => {
      const tokens = settingsTokens(blob);
      if (tokens.filter((item) => !item.revoked_at).length >= CLOUD_TOKEN_LIMIT) {
        throw Object.assign(new Error("Revoke an unused token before creating another."), { status: 409 });
      }
      blob[CLOUD_SETTINGS_TOKENS_KEY] = [row, ...tokens];
      return { blob, result: true };
    });
  }
  return { token, record: publicToken(row) };
}

export async function revokeCloudToken(userId: string, tokenId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(tokenId)) return false;
  const revokedAt = new Date().toISOString();
  const table = await writeTable(
    `cloud_terminal_tokens?id=eq.${encodeURIComponent(tokenId)}&user_id=eq.${encodeURIComponent(userId)}&revoked_at=is.null`,
    { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ revoked_at: revokedAt }) },
  );
  if (!table.missing) return Boolean((table.rows as TokenRow[])[0]);
  const revoked = await mutateSettingsBlob(userId, (blob) => {
    const tokens = settingsTokens(blob);
    const match = tokens.find((token) => token.id === tokenId && !token.revoked_at);
    if (!match) return null;
    match.revoked_at = revokedAt;
    blob[CLOUD_SETTINGS_TOKENS_KEY] = tokens;
    return { blob, result: true };
  });
  return Boolean(revoked);
}

export async function authenticateCloudToken(token: string) {
  const tokenHash = hashCloudSecret(token);
  const table = await readTable(`cloud_terminal_tokens?token_hash=eq.${tokenHash}&revoked_at=is.null&select=id,user_id,label,token_prefix,token_hash,created_at,last_used_at,revoked_at&limit=1`);
  let row = table.missing ? null : (table.rows as TokenRow[])[0] ?? null;
  if (table.missing) {
    const contains = encodeURIComponent(JSON.stringify({ [CLOUD_SETTINGS_TOKENS_KEY]: [{ token_hash: tokenHash }] }));
    const response = await cloudAdminFetch(`user_settings?select=user_id,data&data=cs.${contains}&limit=1`, { cache: "no-store" });
    if (!response.ok) throw new Error("Cloud token storage is unavailable.");
    const rows = await response.json() as Array<{ user_id: string; data?: SettingsBlob }>;
    const match = settingsTokens(rows[0]?.data ?? {}).find((item) => hashesEqual(item.token_hash, tokenHash) && !item.revoked_at);
    if (match) row = { ...match, user_id: rows[0]?.user_id ?? match.user_id };
  }
  if (!row) return null;
  const lastUsedAt = new Date().toISOString();
  if (!table.missing) {
    await cloudAdminFetch(`cloud_terminal_tokens?id=eq.${encodeURIComponent(row.id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ last_used_at: lastUsedAt }),
    }).catch(() => undefined);
  } else {
    await mutateSettingsBlob(row.user_id, (blob) => {
      blob[CLOUD_SETTINGS_TOKENS_KEY] = settingsTokens(blob).map((item) => item.id === row!.id ? { ...item, last_used_at: lastUsedAt } : item);
      return { blob, result: true };
    }).catch(() => undefined);
  }
  return { userId: row.user_id, tokenId: row.id, label: row.label, prefix: row.token_prefix };
}

export async function createCloudPairing(userId: string, tokenId: string) {
  const tokens = await listCloudTokens(userId);
  if (!tokens.some((token) => token.id === tokenId && !token.revokedAt)) {
    throw Object.assign(new Error("Create a token before pairing a phone."), { status: 400 });
  }
  const code = createPairingCode();
  const pairing: PairingRow = {
    user_id: userId,
    token_id: tokenId,
    code_hash: hashCloudSecret(code),
    expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    consumed_at: null,
  };
  const table = await writeTable("cloud_terminal_pairings?on_conflict=user_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(pairing),
  });
  if (table.missing) {
    await mutateSettingsBlob(userId, (blob) => {
      blob[CLOUD_SETTINGS_PAIRING_KEY] = pairing;
      return { blob, result: true };
    });
  }
  return { code, expiresAt: pairing.expires_at, tokenId };
}

export async function consumeCloudPairing(userId: string, code: string) {
  const codeHash = hashCloudSecret(code);
  const now = Date.now();
  const table = await readTable(`cloud_terminal_pairings?user_id=eq.${encodeURIComponent(userId)}&select=user_id,token_id,code_hash,expires_at,consumed_at&limit=1`);
  let pairing = table.missing ? null : (table.rows as PairingRow[])[0] ?? null;
  if (table.missing) pairing = (await loadSettingsSnapshot(userId)).data[CLOUD_SETTINGS_PAIRING_KEY] ?? null;
  if (!pairing || pairing.consumed_at || Date.parse(pairing.expires_at) <= now || !hashesEqual(pairing.code_hash, codeHash)) return null;
  const consumedAt = new Date().toISOString();
  if (!table.missing) {
    await cloudAdminFetch(`cloud_terminal_pairings?user_id=eq.${encodeURIComponent(userId)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ consumed_at: consumedAt }),
    });
  } else {
    const consumed = await mutateSettingsBlob(userId, (blob) => {
      const current = blob[CLOUD_SETTINGS_PAIRING_KEY] ?? null;
      if (!current || current.consumed_at || Date.parse(current.expires_at) <= Date.now() || !hashesEqual(current.code_hash, codeHash)) {
        return null;
      }
      blob[CLOUD_SETTINGS_PAIRING_KEY] = { ...current, consumed_at: consumedAt };
      return { blob, result: current };
    });
    if (!consumed) return null;
    pairing = consumed;
  }
  const tokens = await listCloudTokens(userId);
  return tokens.find((token) => token.id === pairing!.token_id && !token.revokedAt) ?? null;
}

export function stripCloudSecretsFromSettings(data: Record<string, unknown>) {
  const next = { ...data };
  delete next[CLOUD_SETTINGS_TOKENS_KEY];
  delete next[CLOUD_SETTINGS_PAIRING_KEY];
  return next;
}

export function preserveCloudSecretsFromCurrent(nextData: Record<string, unknown>, current: Record<string, unknown>) {
  return mergePreservedCloudSecrets(nextData, current as SettingsBlob);
}

export async function preserveCloudSecretsInSettings(userId: string, nextData: Record<string, unknown>) {
  const snapshot = await loadSettingsSnapshot(userId);
  return mergePreservedCloudSecrets(nextData, snapshot.data);
}

export async function saveUserSettingsPreservingCloudSecrets(userId: string, nextData: Record<string, unknown>) {
  return withUserSettingsLock(userId, async () => {
    for (let attempt = 0; attempt < SETTINGS_WRITE_ATTEMPTS; attempt += 1) {
      const snapshot = await loadSettingsSnapshot(userId);
      const data = mergePreservedCloudSecrets(nextData, snapshot.data);
      if (await casSaveSettingsBlob(userId, data, snapshot)) return data;
    }
    throw new Error("Unable to save settings.");
  });
}
