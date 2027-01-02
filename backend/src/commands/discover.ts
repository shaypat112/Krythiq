import { searchFirecrawl } from "../research/firecrawl.js";

type DiscoverOptions = { yes?: boolean; offline?: boolean; format: "text" | "json" };

export async function discoverCommand(query: string, options: DiscoverOptions) {
  if (options.offline) {
    console.error("Error: discover requires an external Firecrawl request; remove --offline to continue.");
    process.exitCode = 2;
    return;
  }
  if (!options.yes) {
    console.error("Error: this sends your query to Firecrawl and may use your credits. Remove private information and pass --yes to confirm.");
    process.exitCode = 2;
    return;
  }
  try {
    const { results, creditsUsed } = await searchFirecrawl(query, process.env.FIRECRAWL_API_KEY ?? "");
    const report = { schemaVersion: 1, provider: "firecrawl", retrievedAt: new Date().toISOString(), creditsUsed, results };
    if (options.format === "json") console.log(JSON.stringify(report, null, 2));
    else {
      console.log("Firecrawl search results (external sources; review before use)\n");
      if (!results.length) console.log("No usable results returned.");
      for (const result of results) console.log(`${result.title}\n${result.url}${result.description ? `\n${result.description}` : ""}\n`);
      console.log(creditsUsed === null ? "Provider did not report credit usage." : `Provider-reported usage: ${creditsUsed} credits.`);
    }
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : "Research failed."}`);
    process.exitCode = 1;
  }
}
