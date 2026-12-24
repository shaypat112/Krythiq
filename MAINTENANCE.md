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

Run these checks from the repository root:

| Check | Local command |
| --- | --- |
| ESLint and Prettier | `npm run lint && npm run format:check` |
| Strict TypeScript and Next.js route types | `npm run typecheck` |
| Unit and integration tests with Node coverage for imported modules | `npm run test:coverage` |
| Tests plus local private database contracts when present | `npm test` |
| Production build | `npm run build` |
| Landing-page browser tests | `npx playwright install chromium`, then `npm run test:e2e` |
| Dependency audit | `npm audit --audit-level=low && npm --prefix backend audit --audit-level=low` |

Prettier checks the updated landing components and stylesheet, shared footer,
repository picker, browser tests, and CI workflow.
The browser suite checks the navigation, hero, all four report tabs, section
layouts, and viewport overflow at 320, 375, 390, 430, and 768 px. It also checks
the two-column desktop hero. The scan selector tests use a mock session and
repository responses. For a self-contained local browser run, build with
`NEXT_PUBLIC_SUPABASE_URL=https://krythiq-test.supabase.co NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=landing-smoke-test npm run build` before `npm run test:e2e`.
Set `PLAYWRIGHT_PORT` if the default port is busy, or
`PLAYWRIGHT_CHANNEL=chrome` to use installed Chrome.

GitHub Actions runs lint and format, type checking, unit and integration tests,
the production build and browser smoke tests, CLI checks, and dependency
audits in parallel. It runs the browser tests against the production build with
placeholder public Supabase values, so the public landing tests need no secrets.
Knip runs as a non-blocking report while existing unused-code findings are
addressed. To run the CLI validation locally, run `npm run typecheck`,
`npm run lint`, and `npm test` in `backend`. The last command also builds the
CLI.

Database source contract tests validate schema definitions and do not connect to
a database. Database integration and Docker smoke tests run separately.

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

## Local database maintenance

Database definitions and database-specific tests are maintained in the private local setup. Run `npm run test:database` for the local SQL contract checks and `npm run local:schema` to refresh the private PostgreSQL bootstrap. Public application checks run independently of the local schema.
