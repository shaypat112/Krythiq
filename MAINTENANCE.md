# Repository maintenance

Guided Fixes and Launch Readiness have been removed, including their pages,
scan navigation, prompt-generation and automatic draft-patch APIs, server helpers,
Token pricing, and current documentation links. Repository scanning, reports,
manual repository workspaces, collaboration, and publishing remain available.
The old product roadmap is explicitly marked historical.

The public landing page uses a near-black palette with a scan CTA, an example
report, and a short walkthrough. The sample findings show how the scanner
links issues to file and line numbers. The application no longer depends on
React Three Fiber or Three.js.

## Cleanup and dependency updates

- Removed unreachable legacy landing, profile, billing, and UI code, plus the
  unused repository analyzer and helper functions.
- Removed unused exports and localized implementation types and helpers.
- Replaced broad `any` types in the AI scanner/service and three API callbacks
  with finding types, inferred result types, and explicit file shapes.
- Removed unused direct SWR, glob, Radix icons, and Framer Motion dependencies.
- Declared directly imported Accordion, server-only, and PostCSS dependencies.
- Updated compatible dependency versions in both lockfiles, including Next.js
  and its ESLint config to 16.5.0. The app pins Next.js to that release and
  sets the agent upgrade policy to `security`. The CLI uses patched Glob 14.
- Added Knip 6.41.0, configured for both the application and the separately
  packaged CLI. The `krythiq` dependency is retained for `krythiq.config.mjs`;
  Knip misidentifies it as a self-reference because the root package has the
  same name as the published CLI.

## Repeatable checks

Run `npm run check:maintenance` for application lint, TypeScript, complete Knip
analysis, and local security/contract/unit tests. Run `npm run build` for the
production build. In `backend`, run `npm run typecheck`, `npm run lint`, and
`npm test` (which also builds the CLI). CI now runs these checks.

Fresh installs use the same npm version as CI. The application maintenance
check runs 75 tests, and the CLI suite runs 29 tests. The database integration
checks and Docker smoke tests run separately.

The application suite includes a regression check that the retired routes and
APIs are absent. Existing database contract tests validate source contracts;
they do not connect to a database.

## Remaining maintenance findings

The application lint check passes with 12 warnings in existing code: effect-driven
state updates, a missing effect dependency, and internal hard navigations. No
explicit-any or unused-variable warnings remain. These warnings have not been
suppressed or promoted to errors in this change.

Full application and backend dependency audits report zero vulnerabilities,
including development tools. A scoped override replaces only the Next.js lint
plugin's directory matcher with `tools/eslint-glob`, removing the vulnerable
`fast-glob` → `micromatch` → `braces` chain. Integration tests exercise the
installed plugin's root resolution and internal-link rule. The root also
overrides esbuild to a patched version. No audit exceptions were added.

The local matcher override requires npm 11.13+ and Node 22.20+. CI and Docker
install npm 11.13.0 before `npm ci`; Docker copies both local dependencies before
installation. CI audits all dependencies and fails even on low-severity findings.

Major-version upgrades for ESLint, TypeScript, Stripe, Lucide, and backend tooling
were checked and left for separate migrations. Their integration changes are not
required for this feature removal.

## Database migration pending

`supabase/migrations/20261014000000_remove_retired_workflows.sql` removes obsolete
workflow pricing and drops `change_drafts`, `remediation_items`, and
`launch_snapshots`. Applying it deletes the retired workflow records. Historical
billing transactions and the current repository editor tables are retained.

The migration is committed for review and has not been applied to any database.
