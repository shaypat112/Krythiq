import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const moduleUrl = (source) =>
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const stateKey = "__krythiqSettingsSaveFixture";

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
        return { accessToken: "token", userId: "00000000-0000-4000-8000-000000000044" };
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
      export async function saveUserSettingsPreservingCloudSecrets(userId, nextData) {
        return globalThis.${stateKey}.save(userId, nextData);
      }
      export function stripCloudSecretsFromSettings(data) {
        const next = { ...data };
        delete next.cloudTerminalTokens;
        delete next.cloudTerminalPairing;
        return next;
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
    async save(_userId, nextData) {
      if (fixture.failPreserve) throw new Error("Unable to load cloud token settings.");
      fixture.writes.push(nextData);
      return {
        ...nextData,
        cloudTerminalTokens: [{ id: "kept-token" }],
      };
    },
    async fetch(path) {
      if (path.startsWith("billing_customers")) return jsonResponse([]);
      if (path === "profiles") return jsonResponse([{ id: "ok" }]);
      if (path.startsWith("webhook_endpoints")) return jsonResponse([{ url: "https://example.com" }]);
      throw new Error(`Unexpected settings save call: ${path}`);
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
    assert.equal(payload.settings.scanDepth, 4);
    assert.equal("cloudTerminalTokens" in payload.settings, false);
  });
});

test("settings save fails closed when preserving cloud secrets fails", async () => {
  const fixture = createSaveFixture({ failPreserve: true });
  await withFixture(fixture, async () => {
    const response = await route.POST(saveRequest());
    const payload = await response.json();
    assert.equal(response.status, 503);
    assert.equal(payload.error, "Unable to save settings.");
    assert.equal(fixture.writes.length, 0);
  });
});
