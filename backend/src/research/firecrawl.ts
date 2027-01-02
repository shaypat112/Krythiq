import stripAnsi from "strip-ansi";

export type ResearchResult = { title: string; url: string; description: string };

function isUnsafeControl(character: string) {
  const code = character.codePointAt(0)!;
  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x61c ||
    code === 0x200e || code === 0x200f || (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069);
}

function cleanText(value: unknown, maxLength: number) {
  return typeof value === "string"
    ? [...stripAnsi(value)].map((character) => isUnsafeControl(character) ? " " : character).join("").replace(/\s+/g, " ").trim().slice(0, maxLength)
    : "";
}

async function boundedJson(response: Response) {
  if (!response.body) throw new Error("Firecrawl returned an empty response.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 256 * 1024) throw new Error("Firecrawl response exceeded the size limit.");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new Error("Firecrawl returned an invalid response.");
  }
}

/** Search only the explicit query. Provider content is untrusted data. */
export async function searchFirecrawl(query: string, apiKey: string, fetchImpl: typeof fetch = fetch): Promise<{ results: ResearchResult[]; creditsUsed: number | null }> {
  const normalized = query.trim();
  if (!normalized || normalized.length > 300 || [...normalized].some(isUnsafeControl)) {
    throw new Error("Search query must contain 1–300 characters without control characters.");
  }
  if (!apiKey.trim()) throw new Error("Set FIRECRAWL_API_KEY to your own Firecrawl key.");
  let response: Response;
  try {
    response = await fetchImpl("https://api.firecrawl.dev/v2/search", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
      headers: { Authorization: `Bearer ${apiKey.trim()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: normalized, limit: 5, sources: [{ type: "web" }], lane: "instant", timeout: 10_000, highlights: false }),
    });
  } catch {
    throw new Error("Firecrawl search could not be reached or timed out.");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Firecrawl search failed (HTTP ${response.status}).`);
  }
  const payload = await boundedJson(response);
  if (!payload || typeof payload !== "object" || !("success" in payload) || payload.success !== true || !("data" in payload) || !payload.data || typeof payload.data !== "object" || !("web" in payload.data) || !Array.isArray(payload.data.web)) {
    throw new Error("Firecrawl returned an invalid search response.");
  }
  const seen = new Set<string>();
  const results: ResearchResult[] = [];
  for (const item of payload.data.web) {
    if (!item || typeof item !== "object" || typeof item.url !== "string" || item.url.length > 2048) continue;
    let url: URL;
    try { url = new URL(item.url); } catch { continue; }
    if (url.protocol !== "https:" || url.username || url.password || seen.has(url.href)) continue;
    try { if ([...decodeURIComponent(url.href)].some(isUnsafeControl)) continue; } catch { continue; }
    const title = cleanText(item.title, 200);
    if (!title) continue;
    seen.add(url.href);
    results.push({ title, url: url.href, description: cleanText(item.description, 500) });
    if (results.length === 5) break;
  }
  const creditsUsed = "creditsUsed" in payload && typeof payload.creditsUsed === "number" && Number.isFinite(payload.creditsUsed) && payload.creditsUsed >= 0 ? payload.creditsUsed : null;
  return { results, creditsUsed };
}
