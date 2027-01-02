# Implementation plan and progress

1. Baseline and security: map trust boundaries, reproduce high-impact failures, add regression coverage, and validate database and provider integrations in a safe environment. **In progress; not a complete audit.**
2. Scanner correctness: improve resolution and coverage accounting before expanding rules. Explicit workspace subpath mappings now have regression coverage. Conditional exports, wildcard mappings, framework conventions, and excluded-file accounting remain open.
3. Product experience: inventory functioning routes and workflows, establish shared tokens, then improve navigation, reports, mobile and accessibility using rendered comparisons. Not started.
4. Reliability: design a backward-compatible durable scan lifecycle with leases, cancellation, tenant limits and operational deployment; test crash recovery before migration. Not started.
5. Commercial verification: exercise real auth, teams, Stripe, GitHub, webhooks and CLI in isolated test accounts; validate data retention and rollback. Not started.
6. Release: run all gates, benchmarks, accessibility and security checks, document deployment and obtain evidence from a tested environment. Not started.

Progress ledger: baseline unit tests and typecheck passed. Graph resolution and scan coverage fixes are proposed in PRs #70 and #71. This ledger records only work performed so far, not a claim that the requested overhaul is complete.
