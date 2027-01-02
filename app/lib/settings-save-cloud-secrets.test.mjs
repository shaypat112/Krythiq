import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const moduleUrl = (source) =>
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const stateKey = "__krythiqSettingsSaveFixture";
const userId = "00000000-0000-4000-8000-000000000044";

async function loadSaveRoute() {
  let source = await readFile(new URL("../api/settings/save/route.ts", import.meta.url), "utf8");
  const replacements = {
    "next/server": moduleUrl(`
      export const NextResponse = {
        json(body, init = {}) {
          return new Response(JSON.stringify(body), {
            status: init.status ?? 200,
            headers: { "Content-Type": "application/json" },
          });
        },
      };
    `),
    "@/app/lib/server/supabaseRest": moduleUrl(`
      export class RequestAuthError extends Error {
        constructor(message, status = 401) {
          super(message);
          this.status = status;
        }
      }
      export const getSupabaseEnv = () => ({ url: "https://example.supabase.co", anonKey: "anon" });
      export async function supabaseFetch(_env, path, init = {}) {
        return globalThis.${stateKey}.fetch(path, init);
      }
    `),
    "@/app/lib/server/requestAuth": moduleUrl(`
      export async function requireVerifiedRequestAuth() {
        return { accessToken: "token", userId: "${userId}" };
      }
    `),
    "@/app/lib/server/outboundRequests": moduleUrl(`
      export async function validatePublicHttpsUrl(value) {
        return value ?? null;
      }
    `),
    "@/app/lib/api-rate-limits": new URL("./api-rate-limits.ts", import.meta.url).href,
    "@/app/lib/ai-settings": new URL("./ai-settings.ts", import.meta.url).href,
    "@/app/lib/public-origin": new URL("./public-origin.ts", import.meta.url).href,
    "@/app/lib/server/cloudTerminalStore": moduleUrl(`
      export async function withUserSettingsLock(_userId, run) {
        return run();
      }
      export function stripCloudSecretsFromSettings(data) {
        const next = { ...data };
        delete next.cloudTerminalTokens;
        delete next.cloudTerminalPairing;
        return next;
      }
      export function preserveCloudSecretsFromCurrent(nextData, current) {
        if (globalThis.${stateKey}.failPreserve) {
          throw new Error("Unable to load settings.");
        }
        return {
          ...stripCloudSecretsFromSettings(nextData),
          ...(current.cloudTerminalTokens ? { cloudTerminalTokens: current.cloudTerminalTokens } : {}),
          ...(current.cloudTerminalPairing ? { cloudTerminalPairing: current.cloudTerminalPairing } : {}),
        };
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

const route = await loadSaveRoute();

function createSaveFixture(options = {}) {
  const fixture = {
    writes: [],
    failPreserve: Boolean(options.failPreserve),
    failLoad: Boolean(options.failLoad),
    legacy: Boolean(options.legacy),
    settings: {
      data: {
        scanDepth: 2,
        cloudTerminalTokens: [{ id: "kept-token", token_hash: "abc" }],
      },
      updated_at: "2026-01-01T00:00:00.000Z",
    },
    async fetch(path, init = {}) {
      const method = init.method ?? "GET";
      if (path.startsWith("billing_customers")) return jsonResponse([]);
      if (path === "profiles") return jsonResponse([{ id: "ok" }]);
      if (path.startsWith("webhook_endpoints")) return jsonResponse([{ url: "https://example.com" }]);
      if (path.startsWith("user_settings")) {
        if (method === "GET") {
          if (fixture.legacy) {
            return jsonResponse(
              { message: "Could not find the 'data' column of 'user_settings' in the schema cache" },
              400,
            );
          }
          if (fixture.failLoad) return new Response("unavailable", { status: 500 });
          return jsonResponse([{ data: fixture.settings.data, updated_at: fixture.settings.updated_at }]);
        }
        if (method === "PATCH" || method === "POST") {
          const body = init.body ? JSON.parse(init.body) : {};
          fixture.writes.push(body);
          if (body.data) {
            fixture.settings.data = body.data;
            fixture.settings.updated_at = body.updated_at;
            return jsonResponse([{ data: body.data, updated_at: body.updated_at }]);
          }
          return jsonResponse([{ email_alerts: body.email_alerts, scan_depth: body.scan_depth }]);
        }
      }
      throw new Error(`Unexpected settings save call: ${method} ${path}`);
    },
  };
  return fixture;
}

async function withFixture(fixture, run) {
  globalThis[stateKey] = fixture;
  try {
    return await run();
  } finally {
    delete globalThis[stateKey];
  }
}

function saveRequest(settings = { scanDepth: 4, emailNotifications: true }) {
  return new Request("https://krythiq.test/api/settings/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ settings }),
  });
}

test("settings save keeps fallback cloud secrets and strips them from the response", async () => {
  const fixture = createSaveFixture();
  await withFixture(fixture, async () => {
    const response = await route.POST(saveRequest());
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(fixture.writes.length, 1);
    assert.equal(fixture.writes[0].data.cloudTerminalTokens[0].id, "kept-token");
    assert.equal(payload.settings.scanDepth, 4);
    assert.equal("cloudTerminalTokens" in payload.settings, false);
  });
});

test("settings save fails closed when preserving cloud secrets fails", async () => {
  const fixture = createSaveFixture({ failLoad: true });
  await withFixture(fixture, async () => {
    const response = await route.POST(saveRequest());
    const payload = await response.json();
    assert.equal(response.status, 503);
    assert.equal(payload.error, "Unable to save settings.");
    assert.equal(fixture.writes.length, 0);
  });
});

test("settings save still writes legacy columns when user_settings.data is absent", async () => {
  const fixture = createSaveFixture({ legacy: true });
  await withFixture(fixture, async () => {
    const response = await route.POST(saveRequest());
    assert.equal(response.status, 200);
    assert.equal(fixture.writes.length, 1);
    assert.equal(fixture.writes[0].scan_depth, 4);
    assert.equal("data" in fixture.writes[0], false);
  });
});
