import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import {
  CLOUD_SETTINGS_PAIRING_KEY,
  CLOUD_SETTINGS_TOKENS_KEY,
} from "./cloud-terminal.ts";

const moduleUrl = (source) =>
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const stateKey = "__krythiqCloudTerminalStoreFixture";
const userId = "00000000-0000-4000-8000-000000000044";

async function loadStoreModule() {
  let source = await readFile(new URL("./server/cloudTerminalStore.ts", import.meta.url), "utf8");
  source = source.replace('import "server-only";', "");
  const replacements = {
    "@/app/lib/cloud-terminal": new URL("./cloud-terminal.ts", import.meta.url).href,
    "./admin": moduleUrl(
      `export const adminSupabaseFetch = (...args) => globalThis.${stateKey}.fetch(...args);`,
    ),
    "./logger": moduleUrl(`
      export function logServerWarn(event, context) {
        globalThis.${stateKey}.logs.push({ level: "warn", event, context });
      }
    `),
  };
  for (const [specifier, target] of Object.entries(replacements)) {
    source = source.replaceAll(`"${specifier}"`, JSON.stringify(target));
  }
  return import(
    moduleUrl(
      ts.transpileModule(source, {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
        },
      }).outputText,
    )
  );
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function eqValue(url, name) {
  return url.searchParams.get(name)?.replace(/^eq\./, "") ?? null;
}

function createCloudStore(options = {}) {
  const tokens = [];
  const pairings = new Map();
  const settings = new Map();
  const store = {
    tokens,
    pairings,
    settings,
    missingTables: Boolean(options.missingTables),
    failSettingsLoad: Boolean(options.failSettingsLoad),
    failSettingsWrite: Boolean(options.failSettingsWrite),
    conflictOnce: Boolean(options.conflictOnce),
    delayMs: options.delayMs ?? 0,
    logs: [],
    async fetch(path, init = {}) {
      if (store.delayMs) {
        await new Promise((resolve) => setTimeout(resolve, store.delayMs));
      }
      const method = init.method ?? "GET";
      const url = new URL(`https://example.supabase.co/rest/v1/${path}`);
      const table = url.pathname.split("/").pop();
      const body = init.body ? JSON.parse(init.body) : null;

      if (table === "cloud_terminal_tokens" || table === "cloud_terminal_pairings") {
        if (store.missingTables) {
          return new Response("Could not find the table in the schema cache", { status: 404 });
        }
      }

      if (table === "cloud_terminal_tokens") {
        if (method === "GET") {
          const userFilter = eqValue(url, "user_id");
          const hashFilter = eqValue(url, "token_hash");
          const revokedNull = url.searchParams.get("revoked_at") === "is.null";
          let rows = tokens.slice();
          if (userFilter) rows = rows.filter((row) => row.user_id === userFilter);
          if (hashFilter) rows = rows.filter((row) => row.token_hash === hashFilter);
          if (revokedNull) rows = rows.filter((row) => !row.revoked_at);
          if ((url.searchParams.get("order") ?? "").includes("created_at.desc")) {
            rows.sort((left, right) => right.created_at.localeCompare(left.created_at));
          }
          const limit = Number(url.searchParams.get("limit") ?? rows.length);
          return jsonResponse(rows.slice(0, limit));
        }
        if (method === "POST") {
          tokens.unshift(body);
          return jsonResponse([body], 201);
        }
        if (method === "PATCH") {
          const id = eqValue(url, "id");
          const userFilter = eqValue(url, "user_id");
          const revokedNull = url.searchParams.get("revoked_at") === "is.null";
          const match = tokens.find((row) =>
            row.id === id &&
            (!userFilter || row.user_id === userFilter) &&
            (!revokedNull || !row.revoked_at),
          );
          if (!match) return jsonResponse([]);
          Object.assign(match, body);
          return jsonResponse([match]);
        }
      }

      if (table === "cloud_terminal_pairings") {
        if (method === "GET") {
          const userFilter = eqValue(url, "user_id");
          const row = userFilter ? pairings.get(userFilter) : null;
          return jsonResponse(row ? [row] : []);
        }
        if (method === "POST") {
          pairings.set(body.user_id, body);
          return jsonResponse([body], 201);
        }
        if (method === "PATCH") {
          const userFilter = eqValue(url, "user_id");
          const row = userFilter ? pairings.get(userFilter) : null;
          if (!row) return jsonResponse([]);
          Object.assign(row, body);
          return jsonResponse([row]);
        }
      }

      if (table === "user_settings") {
        if (method === "GET") {
          if (store.failSettingsLoad) return new Response("unavailable", { status: 500 });
          const contains = url.searchParams.get("data")?.replace(/^cs\./, "");
          if (contains) {
            const needle = JSON.parse(contains);
            const wantedHash = needle?.[CLOUD_SETTINGS_TOKENS_KEY]?.[0]?.token_hash;
            const rows = [...settings.entries()]
              .filter(([, row]) =>
                (row.data?.[CLOUD_SETTINGS_TOKENS_KEY] ?? []).some((token) => token.token_hash === wantedHash),
              )
              .map(([id, row]) => ({ user_id: id, data: row.data }));
            return jsonResponse(rows.slice(0, 1));
          }
          const userFilter = eqValue(url, "user_id");
          const row = userFilter ? settings.get(userFilter) : null;
          return jsonResponse(row ? [{ data: row.data, updated_at: row.updated_at }] : []);
        }
        if (method === "POST") {
          if (store.failSettingsWrite) return new Response("write failed", { status: 500 });
          if (settings.has(body.user_id)) {
            return jsonResponse({ message: "duplicate key value violates unique constraint" }, 409);
          }
          settings.set(body.user_id, { data: body.data, updated_at: body.updated_at });
          return jsonResponse([{ data: body.data, updated_at: body.updated_at }], 201);
        }
        if (method === "PATCH") {
          if (store.failSettingsWrite) return new Response("write failed", { status: 500 });
          const userFilter = eqValue(url, "user_id");
          const row = userFilter ? settings.get(userFilter) : null;
          if (!row) return jsonResponse([]);
          if (store.conflictOnce) {
            store.conflictOnce = false;
            return jsonResponse([]);
          }
          const expected = url.searchParams.get("updated_at");
          if (expected === "is.null") {
            if (row.updated_at != null) return jsonResponse([]);
          } else if (expected?.startsWith("eq.")) {
            if (row.updated_at !== expected.slice(3)) return jsonResponse([]);
          }
          row.data = body.data;
          row.updated_at = body.updated_at;
          return jsonResponse([{ data: row.data, updated_at: row.updated_at }]);
        }
      }

      throw new Error(`Unexpected cloud store call: ${method} ${path}`);
    },
  };
  return store;
}

const storeModule = await loadStoreModule();
const {
  authenticateCloudToken,
  consumeCloudPairing,
  createCloudPairing,
  createCloudToken,
  getCloudTerminalStorageMode,
  hashCloudSecret,
  listCloudTokens,
  preserveCloudSecretsInSettings,
  revokeCloudToken,
  saveUserSettingsPreservingCloudSecrets,
  stripCloudSecretsFromSettings,
} = storeModule;

async function withStore(store, run) {
  globalThis[stateKey] = store;
  try {
    return await run();
  } finally {
    delete globalThis[stateKey];
  }
}

test("dedicated tables store hashed tokens and report storageMode tables", async () => {
  const store = createCloudStore();
  await withStore(store, async () => {
    const created = await createCloudToken(userId, "Phone");
    assert.match(created.token, /^kry_cloud_/);
    assert.equal(created.record.label, "Phone");
    assert.equal(store.tokens[0].token_hash, hashCloudSecret(created.token));
    assert.equal(getCloudTerminalStorageMode(), "tables");

    const listed = await listCloudTokens(userId);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, created.record.id);
    assert.equal("token_hash" in listed[0], false);

    const authed = await authenticateCloudToken(created.token);
    assert.equal(authed.userId, userId);
    assert.equal(authed.tokenId, created.record.id);

    const pairing = await createCloudPairing(userId, created.record.id);
    const consumed = await consumeCloudPairing(userId, pairing.code);
    assert.equal(consumed.id, created.record.id);
    assert.equal(await consumeCloudPairing(userId, pairing.code), null);

    assert.equal(await revokeCloudToken(userId, created.record.id), true);
    assert.equal(await authenticateCloudToken(created.token), null);
    assert.equal(await revokeCloudToken(userId, "not-a-uuid"), false);
  });
});

test("missing tables fall back to user_settings and emit a structured warning", async () => {
  const store = createCloudStore({ missingTables: true });
  await withStore(store, async () => {
    const created = await createCloudToken(userId, "Fallback phone");
    assert.equal(getCloudTerminalStorageMode(), "fallback");
    const warning = store.logs.find(
      (entry) => entry.level === "warn" && entry.event === "cloud.terminal.storage_fallback",
    );
    assert.ok(warning);
    assert.equal(warning.context.storageMode, "fallback");

    const blob = store.settings.get(userId).data;
    assert.equal(blob[CLOUD_SETTINGS_TOKENS_KEY][0].token_hash, hashCloudSecret(created.token));
    const listed = await listCloudTokens(userId);
    assert.equal(listed[0].prefix, created.record.prefix);

    const authed = await authenticateCloudToken(created.token);
    assert.equal(authed.tokenId, created.record.id);

    const pairing = await createCloudPairing(userId, created.record.id);
    assert.equal(store.settings.get(userId).data[CLOUD_SETTINGS_PAIRING_KEY].token_id, created.record.id);
    const consumed = await consumeCloudPairing(userId, pairing.code);
    assert.equal(consumed.id, created.record.id);

    const preserved = await preserveCloudSecretsInSettings(userId, {
      scanDepth: 4,
      [CLOUD_SETTINGS_TOKENS_KEY]: [{ token_hash: "client-supplied" }],
    });
    assert.equal(preserved.scanDepth, 4);
    assert.equal(preserved[CLOUD_SETTINGS_TOKENS_KEY][0].id, created.record.id);
    assert.equal(preserved[CLOUD_SETTINGS_TOKENS_KEY][0].token_hash, hashCloudSecret(created.token));

    const stripped = stripCloudSecretsFromSettings(preserved);
    assert.equal(CLOUD_SETTINGS_TOKENS_KEY in stripped, false);
    assert.equal(CLOUD_SETTINGS_PAIRING_KEY in stripped, false);

    assert.equal(await revokeCloudToken(userId, created.record.id), true);
    assert.equal(store.settings.get(userId).data[CLOUD_SETTINGS_TOKENS_KEY][0].revoked_at != null, true);
  });
});

test("concurrent fallback revoke and settings save keep the token revoked", async () => {
  const store = createCloudStore({ missingTables: true, delayMs: 12 });
  await withStore(store, async () => {
    store.settings.set(userId, {
      data: { scanDepth: 2, emailNotifications: true },
      updated_at: "2026-01-01T00:00:00.000Z",
    });
    const created = await createCloudToken(userId, "Race phone");
    const [revoked, saved] = await Promise.all([
      revokeCloudToken(userId, created.record.id),
      saveUserSettingsPreservingCloudSecrets(userId, {
        scanDepth: 5,
        emailNotifications: false,
        companyName: "Krythiq",
      }),
    ]);
    assert.equal(revoked, true);
    assert.equal(saved.scanDepth, 5);
    assert.equal(saved.companyName, "Krythiq");
    const tokens = store.settings.get(userId).data[CLOUD_SETTINGS_TOKENS_KEY];
    assert.equal(tokens[0].id, created.record.id);
    assert.equal(Boolean(tokens[0].revoked_at), true);
    assert.equal(store.settings.get(userId).data.scanDepth, 5);
    assert.equal(await authenticateCloudToken(created.token), null);
  });
});

test("preserveCloudSecretsInSettings fails closed when settings cannot be loaded", async () => {
  const store = createCloudStore({ missingTables: true, failSettingsLoad: true });
  await withStore(store, async () => {
    await assert.rejects(
      () => preserveCloudSecretsInSettings(userId, { scanDepth: 3 }),
      /Unable to load cloud token settings/,
    );
    await assert.rejects(
      () => saveUserSettingsPreservingCloudSecrets(userId, { scanDepth: 3 }),
      /Unable to load cloud token settings/,
    );
    assert.equal(store.settings.size, 0);
  });
});

test("fallback writes retry compare-and-swap conflicts and then succeed", async () => {
  const store = createCloudStore({ missingTables: true, conflictOnce: true });
  await withStore(store, async () => {
    store.settings.set(userId, {
      data: { scanDepth: 3 },
      updated_at: "2026-01-01T00:00:00.000Z",
    });
    const created = await createCloudToken(userId, "Retry phone");
    assert.equal(store.settings.get(userId).data[CLOUD_SETTINGS_TOKENS_KEY][0].id, created.record.id);
    assert.equal(store.conflictOnce, false);
  });
});

test("cloud token storage errors stay unavailable instead of falling back silently", async () => {
  const store = createCloudStore();
  store.fetch = async () => new Response("boom", { status: 500 });
  await withStore(store, async () => {
    await assert.rejects(() => listCloudTokens(userId), /Cloud token storage is unavailable/);
  });
});
