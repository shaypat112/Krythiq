# Engineering audit ledger

This is a partial, evidence-led audit, not a complete security review. Open issues and pull requests could not be inspected because GitHub was unreachable. No conclusion about absence of P0 issues follows from the checks below.

| Priority | Evidence and root cause | Impact and action | Regression / complexity / dependencies |
| --- | --- | --- | --- |
| P1 | `resolveModuleSpecifier` in `app/lib/code-intelligence/resolution.ts` treated workspace subpaths as physical paths, ignoring explicit package export mappings. Reproduce with `@acme/core/helper` mapped to `./src/helper.ts`. | Real imported modules could appear unused. [PR #70](https://github.com/shaypat112/Krythiq/pull/70) proposes explicit string subpath resolution; conditional and wildcard cases remain uncertain. | `code-graph.test.mjs` covers mapped and conditional imports. Small; no persisted schema change. |
| P1 | `scanGithubRepository` in `app/services/githubScanner.ts` performs ingestion and analysis within the request lifecycle. | Long scans depend on request lifetime; durable retries and worker recovery require a queue and deployment support. | Integration and crash-recovery tests needed. Large; requires database and hosting decisions. |
| P1 | `coverageComplete` in `app/services/githubScanner.ts` compares selected and eligible counts, while files excluded by size are not eligible and unsupported blob encodings can be omitted after selection. | Coverage can overstate the loaded inventory. [PR #71](https://github.com/shaypat112/Krythiq/pull/71) proposes conservative accounting; end-to-end behavior and distinct exclusion reasons still need verification. | Unit tests cover exclusion and loading counts. Medium; report compatibility needs review. |
| P2 | `npm run check:unused` reports `components/ui/combobox.tsx` and `components/ui/input-group.tsx`. | Maintenance gate fails. Confirm dynamic consumers before removal. | Knip plus consumer audit; small. |
| P2 | `npm run lint` reports 15 existing warnings. | Potential interaction and maintainability issues need individual investigation; warnings alone do not prove defects. | Behavior-specific tests; variable complexity. |

Further work: review authorization, billing idempotency, repository ingestion, all customer workflows, CLI parity, accessibility, dependency resolution, and deployment against real services. Do not interpret their absence from this table as a pass.
