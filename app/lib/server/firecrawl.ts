import "server-only";

import { logServerError, logServerInfo } from "./logger";

export type PublicRepositoryContext = { url: string; markdown: string };

export async function fetchPublicRepositoryContext(repository: string): Promise<PublicRepositoryContext | null> {
  const apiKey = process.env.FIRECRAWL_API_KEY?.trim();
  // Accept a GitHub slug from a scan that has already confirmed public visibility.
  if (!apiKey || !/^[\w-]+\/[\w.-]+$/.test(repository) || /\/\.{1,2}$/.test(repository)) return null;

  const url = `https://github.com/${repository}`;
  try {
    const response = await fetch("https://api.firecrawl.dev/v2/scrape", {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(6_000),
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: true, timeout: 5_000 }),
    });
    if (!response.ok) {
      logServerInfo("firecrawl.context_unavailable", { status: response.status });
      return null;
    }
    const result = await response.json() as {
      success?: boolean;
      data?: { markdown?: unknown; metadata?: { statusCode?: number; sourceURL?: string; url?: string } };
    };
    if (!result.success || typeof result.data?.markdown !== "string") return null;
    const metadata = result.data.metadata;
    const finalUrl = metadata?.url ?? metadata?.sourceURL;
    if (metadata?.statusCode !== 200 || finalUrl?.replace(/\/$/, "").toLowerCase() !== url.toLowerCase()) return null;
    const markdown = result.data.markdown.trim().slice(0, 4_000);
    return markdown ? { url, markdown } : null;
  } catch (error) {
    logServerError("firecrawl.context_failed", error);
    return null;
  }
}
