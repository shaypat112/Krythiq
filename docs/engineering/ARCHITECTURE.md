# Architecture snapshot

The Next.js application serves UI and API routes from `app/`. `app/services/githubScanner.ts` retrieves repository metadata and blobs through GitHub, invokes deterministic source and dependency analysis, and produces report data. `app/lib/code-intelligence/` builds a TypeScript/JavaScript module graph, estimates reachability and identifies candidate exports and duplicates. Findings are heuristic and graph completeness depends on inventory, supported syntax, entry points and resolution.

The independently packaged `backend/` is a CLI with commands for local scanning, authentication, reports and optional AI. Shared scan-core and code-intelligence modules are mirrored between web and CLI, with tests checking that the copies stay aligned. Runtime integrations and coverage can still differ. Supabase, Stripe, GitHub, and optional AI providers are external operational dependencies. The existing request-bound scan path is not a durable worker queue.

PR #70 proposes explicit string subpath mappings for workspace packages. Conditional and wildcard subpath exports are left unresolved when encountered; diagnostics reduce reachability confidence. The graph has a single resolved target per import, so modeling multiple conditional targets requires a contract and graph design change. Other export-map cases remain incomplete.
