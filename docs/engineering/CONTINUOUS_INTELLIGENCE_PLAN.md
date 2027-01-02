# Continuous Codebase Intelligence: initial audit and plan

This is an incremental plan, not a claim that the platform is complete. The current web and CLI code-intelligence modules are mirrored, with a test enforcing source parity. They already provide import graph reachability, duplicate and clone candidates, architecture cycles and coupling, complexity, frontend checks, and coverage diagnostics. CLI scans can run offline; optional Ollama and hosted providers already exist. The web scanner persists reports, but remains request-bound. Existing retention removes scan history after 30 days; continuous history requires an explicit compatible retention design.

## Verified priorities

1. **P0 — report persistence and charging.** `handleGitHubScan` can return success after both report inserts fail; the API can complete the reserved token charge and emit a completion event without a saved report. Fail safely and test the refund path. No cross-tenant vulnerability is asserted without database evidence.
2. **P1 — cycle evidence.** The representative path for a strongly connected component can omit the closing edge while being described as a cycle. Fix the path construction and test every displayed edge in both mirrored implementations.
3. **P1 — impact foundation.** Reuse the existing resolved module graph to provide bounded reverse dependency paths. Treat these as structural relationships, not proven runtime effects; surface missing-resolution and inventory caveats. Symbol calls, runtime paths, PR checks, and graph persistence are outside this milestone.
4. **P1 — coverage and provider safety.** CLI inventory and module resolution do not model all workspace conventions. The existing Firecrawl helper only scrapes confirmed public GitHub pages; there is no Discover search, durable research budget, or research persistence. Do not introduce automatic private-context uploads or paid shared-key research without those controls.
5. **P2 — operational path.** Design durable jobs, worker recovery, and tenant quotas around the actual hosting and private database contracts. Do not claim this exists today.

## Product direction and differentiation

Knip already covers framework-aware unused-code analysis; Fallow covers React/Next conventions and clones; GitHub CodeQL, Snyk, and Semgrep provide mature security and reachability workflows; CodeRabbit supplies PR summaries. A plausible Krythiq opportunity is to connect local deterministic paths, explicit uncertainty, optional sourced research, and verification in one workflow. This is a product hypothesis, not a benchmarked superiority claim.

Firecrawl's [search API](https://docs.firecrawl.dev/api-reference/endpoint/search) accepts a query and bounded options; its [search documentation](https://docs.firecrawl.dev/features/search) describes returned source groups and provider behavior. Any future research feature should begin with explicit user-entered queries, server-side credentials, strict request and result bounds, authenticated usage limits, provenance, and clear data-sharing controls. No live provider integration or pricing assessment has been performed.

## Next phases

After correctness and a tested local impact path: evaluate a focused explorer over existing graph artifacts; add opt-in research only with enforceable budgets and privacy controls; then evaluate durable scan jobs, historical retention, and GitHub checks with tested migrations and operational infrastructure. Review real-provider integration, RLS, accessibility, performance, and billing consistency before any production-readiness claim.
