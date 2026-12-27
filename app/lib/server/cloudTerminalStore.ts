import "server-only";

/*
  Preferred table (apply in the private Krythiq schema; SQL files are gitignored):

  create table if not exists cloud_terminal_tokens (
    id uuid primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    label text not null,
    token_prefix text not null,
    token_hash text not null unique,
    created_at timestamptz not null default now(),
    last_used_at timestamptz,
    revoked_at timestamptz
  );

  create table if not exists cloud_terminal_pairings (
    user_id uuid primary key references auth.users(id) on delete cascade,
    token_id uuid not null,
    code_hash text not null,
    expires_at timestamptz not null,
    consumed_at timestamptz
  );

  If those tables are absent, hashed tokens are stored in user_settings.data
  under server-only keys and stripped from settings load/save responses.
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

export const hashCloudSecret = (value: string) => createHash("sha256").update(value).digest("hex");
export const createCloudSecret = () => `${CLOUD_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
export const cloudTokenPrefix = (token: string) => token.slice(0, 16);

const PAIRING_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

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

async function readTable(path: string) {
  const response = await adminSupabaseFetch(path, { cache: "no-store" });
  const body = await response.text();
  if (!response.ok && tableMissing(response.status, body)) return { missing: true as const, rows: [] as never[] };
  if (!response.ok) throw new Error("Cloud token storage is unavailable.");
  return { missing: false as const, rows: body ? JSON.parse(body) : [] };
}

async function writeTable(path: string, init: RequestInit) {
  const response = await adminSupabaseFetch(path, init);
  const body = await response.text();
  if (!response.ok && tableMissing(response.status, body)) return { missing: true as const, rows: [] as never[] };
  if (!response.ok) throw new Error("Cloud token storage is unavailable.");
  return { missing: false as const, rows: body ? JSON.parse(body) : [] };
}

async function loadSettingsBlob(userId: string): Promise<SettingsBlob> {
  const response = await adminSupabaseFetch(`user_settings?user_id=eq.${encodeURIComponent(userId)}&select=data&limit=1`, { cache: "no-store" });
  if (!response.ok) throw new Error("Unable to load cloud token settings.");
  const rows = await response.json() as Array<{ data?: SettingsBlob }>;
  return rows[0]?.data && typeof rows[0].data === "object" ? rows[0].data : {};
}

async function saveSettingsBlob(userId: string, data: SettingsBlob) {
  const response = await adminSupabaseFetch("user_settings?on_conflict=user_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ user_id: userId, data, updated_at: new Date().toISOString() }),
  });
  if (!response.ok) throw new Error("Unable to save cloud token settings.");
}

function settingsTokens(blob: SettingsBlob): TokenRow[] {
  return Array.isArray(blob[CLOUD_SETTINGS_TOKENS_KEY]) ? blob[CLOUD_SETTINGS_TOKENS_KEY] as TokenRow[] : [];
}

export async function listCloudTokens(userId: string) {
  const table = await readTable(`cloud_terminal_tokens?user_id=eq.${encodeURIComponent(userId)}&select=id,user_id,label,token_prefix,token_hash,created_at,last_used_at,revoked_at&order=created_at.desc`);
  const rows = table.missing ? settingsTokens(await loadSettingsBlob(userId)) : table.rows as TokenRow[];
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
    const blob = await loadSettingsBlob(userId);
    blob[CLOUD_SETTINGS_TOKENS_KEY] = [row, ...settingsTokens(blob)];
    await saveSettingsBlob(userId, blob);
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
  const blob = await loadSettingsBlob(userId);
  const tokens = settingsTokens(blob);
  const match = tokens.find((token) => token.id === tokenId && !token.revoked_at);
  if (!match) return false;
  match.revoked_at = revokedAt;
  blob[CLOUD_SETTINGS_TOKENS_KEY] = tokens;
  await saveSettingsBlob(userId, blob);
  return true;
}

export async function authenticateCloudToken(token: string) {
  const tokenHash = hashCloudSecret(token);
  const table = await readTable(`cloud_terminal_tokens?token_hash=eq.${tokenHash}&revoked_at=is.null&select=id,user_id,label,token_prefix,token_hash,created_at,last_used_at,revoked_at&limit=1`);
  let row = table.missing ? null : (table.rows as TokenRow[])[0] ?? null;
  if (table.missing) {
    const contains = encodeURIComponent(JSON.stringify({ [CLOUD_SETTINGS_TOKENS_KEY]: [{ token_hash: tokenHash }] }));
    const response = await adminSupabaseFetch(`user_settings?select=user_id,data&data=cs.${contains}&limit=1`, { cache: "no-store" });
    if (!response.ok) throw new Error("Cloud token storage is unavailable.");
    const rows = await response.json() as Array<{ user_id: string; data?: SettingsBlob }>;
    const match = settingsTokens(rows[0]?.data ?? {}).find((item) => hashesEqual(item.token_hash, tokenHash) && !item.revoked_at);
    if (match) row = { ...match, user_id: rows[0]?.user_id ?? match.user_id };
  }
  if (!row) return null;
  const lastUsedAt = new Date().toISOString();
  if (!table.missing) {
    await adminSupabaseFetch(`cloud_terminal_tokens?id=eq.${encodeURIComponent(row.id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ last_used_at: lastUsedAt }),
    }).catch(() => undefined);
  } else {
    const blob = await loadSettingsBlob(row.user_id);
    blob[CLOUD_SETTINGS_TOKENS_KEY] = settingsTokens(blob).map((item) => item.id === row!.id ? { ...item, last_used_at: lastUsedAt } : item);
    await saveSettingsBlob(row.user_id, blob).catch(() => undefined);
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
    const blob = await loadSettingsBlob(userId);
    blob[CLOUD_SETTINGS_PAIRING_KEY] = pairing;
    await saveSettingsBlob(userId, blob);
  }
  return { code, expiresAt: pairing.expires_at, tokenId };
}

export async function consumeCloudPairing(userId: string, code: string) {
  const codeHash = hashCloudSecret(code);
  const now = Date.now();
  const table = await readTable(`cloud_terminal_pairings?user_id=eq.${encodeURIComponent(userId)}&select=user_id,token_id,code_hash,expires_at,consumed_at&limit=1`);
  let pairing = table.missing ? null : (table.rows as PairingRow[])[0] ?? null;
  if (table.missing) pairing = (await loadSettingsBlob(userId))[CLOUD_SETTINGS_PAIRING_KEY] ?? null;
  if (!pairing || pairing.consumed_at || Date.parse(pairing.expires_at) <= now || !hashesEqual(pairing.code_hash, codeHash)) return null;
  const consumedAt = new Date().toISOString();
  if (!table.missing) {
    await adminSupabaseFetch(`cloud_terminal_pairings?user_id=eq.${encodeURIComponent(userId)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ consumed_at: consumedAt }),
    });
  } else {
    const blob = await loadSettingsBlob(userId);
    blob[CLOUD_SETTINGS_PAIRING_KEY] = { ...pairing, consumed_at: consumedAt };
    await saveSettingsBlob(userId, blob);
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

export async function preserveCloudSecretsInSettings(userId: string, nextData: Record<string, unknown>) {
  const current = await loadSettingsBlob(userId).catch(() => ({} as SettingsBlob));
  return {
    ...stripCloudSecretsFromSettings(nextData),
    ...(current[CLOUD_SETTINGS_TOKENS_KEY] ? { [CLOUD_SETTINGS_TOKENS_KEY]: current[CLOUD_SETTINGS_TOKENS_KEY] } : {}),
    ...(current[CLOUD_SETTINGS_PAIRING_KEY] ? { [CLOUD_SETTINGS_PAIRING_KEY]: current[CLOUD_SETTINGS_PAIRING_KEY] } : {}),
  };
}
