# Contributing to Krythiq

Thanks for helping improve Krythiq. This guide covers local setup for the web app and the CLI, the Node.js versions we support, and which checks you can run from a public clone.

Please read [SECURITY.md](SECURITY.md) before reporting a vulnerability. Do not open a public issue for a suspected security problem.

## Supported versions

Use these versions for the web app, the CLI in `backend/`, CI, and Docker:

- **Node.js 22.20.0 or newer** (Node.js 22 LTS)
- **npm 11.13.0 or newer**

Check what you have installed:

```bash
node -v
npm -v
```

If npm is older than 11.13.0, install the version CI uses:

```bash
npm install --global npm@11.13.0
```

The root `package.json`, `backend/package.json`, GitHub Actions, and both Dockerfiles all use this same Node.js 22.20+ baseline.

## What a public clone includes

A public clone contains the application and CLI source. The private database setup is **not** in Git. These paths are gitignored:

- `/supabase/`
- `/postgres/`
- `/tests/database/`
- `*.sql`

That means some local commands only work if you already have the authorized private database files. Most contributor checks do **not** need them.

### Commands that work on a public clone

These commands do not need the private database setup:

```bash
npm install
npm run lint
npm run format:check
npm run typecheck
npm run test:unit
NEXT_PUBLIC_SUPABASE_URL=https://krythiq-test.supabase.co \
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=landing-smoke-test \
npm run build
npx playwright install chromium
npm run test:e2e
```

CLI checks also work on a public clone:

```bash
cd backend
npm ci
npm run typecheck
npm run lint
npm test
```

`npm test` in `backend/` builds the CLI, then runs its unit tests.

`npm run build` and `npm run test:e2e` need the public Supabase URL and key. For a self-contained check that matches CI, use placeholder values:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://krythiq-test.supabase.co \
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=landing-smoke-test \
npm run build
npx playwright install chromium
npm run test:e2e
```

### Commands that need the private database setup

These commands need the private Supabase/Postgres files that are excluded from public clones:

| Command | Why it needs the private setup |
| --- | --- |
| `npm run local:up` | Starts the local Docker stack and applies private migrations |
| `npm run local:schema` | Regenerates the private PostgreSQL bootstrap |
| `npm run test:database` | Runs database contract tests against that private schema |
| `npm run test:cli-db` | Runs CLI session database tests from `postgres/` |
| `npm run test:local` | Smoke-tests the local Docker stack after `local:up` |

If you do not have those private files, skip the commands in this table. You can still lint, typecheck, test, and build the app and CLI.

## Local setup: web app

1. Install Node.js 22.20+ and npm 11.13+.
2. Clone the repository and install dependencies:

```bash
git clone https://github.com/shaypat112/Krythiq.git
cd Krythiq
npm install
```

3. Copy the environment values you need into `.env.local`. See the Local development section of [README.md](README.md) for the full list. The public landing page can run with placeholder Supabase values; signed-in features need a real Supabase project.

4. Start the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

To prepare the local CLI package used by the web app:

```bash
npm run install:backend
```

### Optional: full local stack with Docker

`npm run local:up` needs Docker, the Supabase CLI, **and** the private database files. Restore your authorized local Supabase configuration and migrations before running it. A public clone alone is not enough for this path.

When those files are present:

```bash
npm run local:up
npm run local:status
npm run local:down
```

## Local setup: CLI (`backend/`)

The CLI is a separate package. It does not need the web app or the private database to build and test.

```bash
cd backend
npm ci
npm run build
node dist/index.js --help
```

Useful CLI checks:

```bash
npm run typecheck
npm run lint
npm test
```

See [backend/README.md](backend/README.md) for CLI commands, configuration, and publishing notes.

## Checks to run before opening a change

From the repository root, on a public clone:

```bash
npm run lint
npm run format:check
npm run typecheck
npm run test:unit
NEXT_PUBLIC_SUPABASE_URL=https://krythiq-test.supabase.co \
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=landing-smoke-test \
npm run build
npm run test:e2e
```

Then run the CLI checks:

```bash
cd backend
npm run typecheck
npm run lint
npm test
```

If you have the private database setup, you can also run `npm run test:database` and `npm run test:cli-db`. Those extra checks are optional for public contributions.

GitHub Actions runs lint and format, type checking, unit tests with coverage, the production build, browser smoke tests, CLI checks, and dependency audits.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Keep the change focused.
3. Run the public-clone checks listed above.
4. Open a pull request that explains what changed and why.
5. Fill in the pull request checklist.

Use the bug report or feature request templates when opening an issue. For security reports, follow [SECURITY.md](SECURITY.md).
