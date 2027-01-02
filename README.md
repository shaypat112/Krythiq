# Krythiq

Repository: <https://github.com/shaypat112/Krythiq>

Krythiq is a codebase intelligence platform for examining repository structure, potential code and security issues, and their supporting evidence. It combines deterministic checks with optional AI-generated context and presents findings, architecture notes, and scan history in a web workspace.

The repository also contains the publishable `krythiq` CLI, which scans local projects and analyzes terminal failures without requiring the web application.

## What it does

- Scans public and authorized private GitHub repositories
- Detects risky code patterns and possible exposed credentials
- Builds a repository profile from languages, manifests, file sizes, and source metrics
- Uses Mistral to produce bounded architecture and security summaries
- Tracks findings, review status, scan history, and recent activity
- Supports teams, environments, notifications, outgoing webhooks, and retention controls
- Provides Stripe-backed billing and account management
- Includes a local CLI for security scans, CI output, and terminal trace analysis
- Explains local static import paths to a selected file with `krythiq impact . --file src/example.ts`; results are bounded candidates, not predictions of runtime behavior

## Architecture

Krythiq is split into two applications that share the same product domain but run independently:

```text
┌──────────────────────────────── Web platform ────────────────────────────────┐
│                                                                             │
│  Next.js pages and client UI                                                │
│        │                                                                    │
│        ▼                                                                    │
│  App Router API handlers ──► authentication, teams, billing, settings       │
│        │                                                                    │
│        ├──► GitHub API ──► static rules ──► repository profile              │
│        ├──► Mistral API ──► architecture and security intelligence          │
│        ├──► Supabase ──► users, scans, findings, teams, and activity        │
│        └──► Stripe / Resend / outgoing webhooks                             │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘

┌──────────────────────────────── Local CLI ──────────────────────────────────┐
│                                                                             │
│  krythiq scan ──► discovery ──► builtin + custom rules + Semgrep + npm audit │
│  krythiq run  ──► wrapped process ──► trace extraction ──► Anthropic         │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Web scan flow

1. The browser sends an authenticated repository scan request to `app/api/scan/github`.
2. The server validates the GitHub URL and uses the supplied provider token or server-side GitHub token to read repository metadata and supported source files.
3. The scanner checks TypeScript, JavaScript, Python, Go, Rust, Java, C#, and PHP files. Dependencies, build output, Git metadata, and oversized files are excluded.
4. Findings are normalized and combined with a repository profile.
5. When Mistral is configured, a bounded subset of the scan is used to generate a summary, security posture, strengths, and prioritized recommendations.
6. The result is written to Supabase. Notifications, activity records, retention cleanup, and configured webhook deliveries run after a successful scan.
7. Progress can be returned to the UI over server-sent events; completed reports are available under `/reports`.

Authentication is carried by a Supabase access token. Database access is performed through Supabase REST with the user token so Row Level Security remains the authorization boundary.

## Project structure

```text
app/
├── api/                  # Server-side route handlers
├── auth/                 # Supabase authentication UI
├── dashboard/            # Redirect to account settings
├── documentation/        # Product and CLI documentation
├── landing-page/         # Public marketing site
├── lib/                  # Browser utilities and server integrations
│   └── server/           # Auth, teams, webhooks, retention, and AI helpers
├── reports/              # Scan reports and finding detail views
├── routes/               # Scan orchestration
├── scan/                 # Repository scan workspace
├── services/             # GitHub repository scanner
└── settings/             # Account, team, billing, and integration settings

backend/
├── src/commands/         # CLI commands, including scan, impact, report, doctor, and run
├── src/lib/              # Mistral integration
├── src/utils/            # Configuration, updates, and trace extraction
└── README.md             # Complete CLI documentation

components/
├── ui/                   # Shared Radix-based UI primitives
└── ...                   # Reusable presentation components

public/                   # Static images and social metadata
```

## Technology

- Next.js 16 App Router and React 19
- TypeScript and Tailwind CSS 4
- Supabase Auth, Postgres, REST, and Row Level Security
- Mistral for repository intelligence
- Anthropic for CLI terminal trace analysis
- Stripe for subscriptions and billing
- Resend for transactional email
- Radix UI, Motion, and Recharts

## Local development

### Run everything locally with Docker

Requirements: Docker Desktop (running), Node.js 22.20+, npm 11.13+, and the Supabase CLI
(`brew install supabase/tap/supabase` on macOS).

```bash
npm run local:up
```

The private database setup is maintained locally and is excluded from Git and application Docker images. Restore your authorized local Supabase configuration and migrations before running this command. A public clone contains the application code only.

This starts Docker containers for Postgres 17, Supabase Auth, REST, Realtime,
Storage, Studio, Mailpit, and the Next.js frontend/API. The web backend is in
`app/api/`; `backend/` is the independent CLI, not an HTTP service.

- App: http://localhost:3000
- Database dashboard: http://localhost:54323
- Signup, magic-link, and password-reset emails: http://localhost:54324
- Supabase API: http://localhost:54321
- Postgres: `postgresql://postgres:postgres@localhost:54322/postgres`

Sign up in the app and open the confirmation email in Mailpit. No hosted
Supabase or email-provider account is needed. GitHub OAuth and external AI,
billing, and repository integrations still require their provider credentials.
Add optional API keys to the generated, gitignored `.env.docker`, then run
`docker compose up -d --force-recreate frontend`. `local:up` regenerates that
file with local-only defaults; it does not change your existing `.env.local`.

```bash
npm run local:status       # Container health and ports
npm run test:local         # Schema, authenticated CRUD, signup, session, and API smoke tests
npm run local:down         # Stop containers, retaining database volumes
npm run local:up           # Start again; migrations apply on first initialization
```

Frontend source directories and the proxy are mounted for hot reload. Re-run
`local:up` after dependency changes. Database volumes persist across stops.
`supabase db reset` deletes local data and rebuilds the schema; use it only when
you intentionally want a clean database. The Supabase CLI manages database
services separately from `compose.yaml`, following its local Docker workflow.

Run the CLI in its own container:

```bash
docker compose --profile cli build backend
docker compose run --rm backend --help
docker compose run --rm backend scan /workspace/app --format json
```

The repository is mounted read-only into the CLI container; authentication
configuration uses a separate named volume. Optional Semgrep is not bundled.
For `connect`, run the CLI on the host with
`KRYTHIQ_DASHBOARD_URL=http://localhost:3000 node backend/dist/index.js connect`.

The private migrations bootstrap a fresh local database. Running `npm run local:up` also refreshes an ignored PostgreSQL migration bundle (no exported database records). Use `npm run local:schema` to regenerate it without starting Docker. Database contract tests are available locally through `npm run test:database`. The application test suite runs without access to private migrations in public clones.

### Run the app directly on the host

Requirements: Node.js 22.20+, npm 11.13+, and a Supabase project (hosted or local Docker).

### Install and run

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Create `.env.local` with the services needed for the part of the application you are developing:

```dotenv
# Required by authenticated application features
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
# Optional legacy fallback:
NEXT_PUBLIC_SUPABASE_ANON_KEY=

# Repository access and AI scan summaries
GITHUB_TOKEN=
MISTRAL_API_KEY=
MISTRAL_MODEL=mistral-large-latest
GROQ_API_KEY=
GROQ_MODEL=llama-3.3-70b-versatile
XAI_API_KEY=
GROK_MODEL=grok-4.5

# Public application URL
NEXT_PUBLIC_SITE_URL=http://localhost:3000

# Billing — secret and publishable keys must both be test or both be live
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_...
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY=true
STRIPE_PRICE_PRO=
STRIPE_PRICE_TEAM=
STRIPE_PRICE_MAX=
STRIPE_PRICE_PRO_YEARLY=
STRIPE_PRICE_TEAM_YEARLY=
STRIPE_PRICE_MAX_YEARLY=
STRIPE_PRICE_TOKENS_250=
STRIPE_PRICE_TOKENS_750=
STRIPE_PRICE_TOKENS_2000=
TOKEN_ADMIN_GITHUB_LOGIN=your-admin-github-login

# Email notifications
RESEND_API_KEY=
RESEND_FROM_EMAIL=
REFERRAL_SIGNING_SECRET=

# Privileged server operations
SUPABASE_SERVICE_ROLE_KEY=
```

Stripe secret and publishable keys must be from the same mode. Test keys
(`sk_test_` / `pk_test_`) keep checkout in test mode. Live keys (`sk_live_` /
`pk_live_`) enable real charges. Mixed test/live keys are rejected, and webhook
events must match the configured mode.

Never expose `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `REFERRAL_SIGNING_SECRET`, or provider API keys through a `NEXT_PUBLIC_` variable.

`REFERRAL_SIGNING_SECRET` must contain at least 32 random characters. It protects
normalized referral-email hashes and signed opt-out links. Apply the required private database migrations before enabling Tokens, referrals, or paid scans. Repository scan tiers cost 30 Tokens for Low,
50 Tokens for Mid, and 70 Tokens for High coverage. The qualifying
referral action is the referred user’s first
successfully completed paid AI action; failed operations are refunded and do not
qualify. Token packs can be purchased from `/buy-tokens` after the matching
Stripe prices and webhook are configured.

`GITHUB_TOKEN`, Mistral, Stripe, Resend, and service-role credentials are feature-specific. The Supabase public URL and anon key are required for authentication and most dashboard workflows.

## Useful commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Next.js development server |
| `npm run build` | Create a production build |
| `npm start` | Run the production build |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Check TypeScript without emitting files |
| `npm run format:check` | Check formatting for gated source, tests, and workflows |
| `npm run test:unit` | Run unit and integration tests |
| `npm run test:coverage` | Run unit tests and enforce coverage thresholds |
| `npm run test:e2e` | Run Playwright browser smoke tests |
| `GET /api/health` | Readiness and configuration diagnostics without secrets |
| `npm run install:backend` | Install and build the CLI package |
| `npm run build:backend` | Build the existing CLI installation |

## CLI

The CLI lives in `backend/` and has its own dependencies and release lifecycle:

```bash
cd backend
npm ci
npm run build
node dist/index.js --help
```

Common workflows:

```bash
krythiq init
krythiq doctor .
krythiq scan . --format json --output .krythiq/reports/scan.json
krythiq report .krythiq/reports/scan.json --min-severity high
krythiq scan --ci --fail-on high --format sarif
krythiq run "npm test" --no-ai
```

CLI 0.3.0 is available with `npm install -g krythiq@latest`; source checkouts can also build `backend/` locally. `doctor` checks local prerequisites, `scan --output` saves reusable artifacts, and `report` filters or converts them without rescanning. Scan History on the site adds repository search, severity filters, sorting, refresh, and terminal/web source labels across the 50 most recent scans in the selected scope. Its list API requests summary fields instead of full finding payloads.

The base local scan does not call an AI provider. Semgrep `--config auto` may use Semgrep's network services according to Semgrep's own behavior. AI-assisted scan summaries require an explicit `--ai` option and Mistral credentials; up to 50 findings and their captured snippets are sent. Terminal trace analysis sends recognized stderr stack traces to Anthropic unless disabled with `--no-ai`.

See [`backend/README.md`](backend/README.md) for installation, configuration, custom rules, CI usage, publishing, and the full command reference.

## Design principles

- **Server-owned integrations:** provider credentials, billing operations, and privileged data access stay in server route handlers.
- **User-scoped data:** Supabase access tokens and Row Level Security keep reports and settings scoped to the authenticated user or team.
- **Bounded analysis:** scans limit file types, file count, file size, and AI context to keep work predictable.
- **Graceful degradation:** static scanning remains useful when optional AI, email, or webhook integrations are unavailable.
- **Traceable findings:** each finding includes a location, severity, rule type, source, explanation, and suggested next action where available.
- **Separated delivery surfaces:** the hosted dashboard and local CLI can evolve and deploy independently.

## Deployment

Build the web application with:

```bash
npm run build
npm start
```

For production, configure the environment variables above, apply the required Supabase schema and RLS policies, register the Stripe webhook at `/api/stripe/webhook`, and set `NEXT_PUBLIC_SITE_URL` to the public origin.

### Stripe products, prices, and webhooks

Create these Stripe objects in the same mode as the API keys:

| Env var | Stripe object | Type |
| --- | --- | --- |
| `STRIPE_PRICE_PRO` | Pro plan, $20/month | Recurring monthly price |
| `STRIPE_PRICE_PRO_YEARLY` | Pro plan, $192/year | Recurring yearly price |
| `STRIPE_PRICE_TEAM` | Plus plan, $100/month | Recurring monthly price |
| `STRIPE_PRICE_TEAM_YEARLY` | Plus plan, $960/year | Recurring yearly price |
| `STRIPE_PRICE_MAX` | Max plan, $250/month | Recurring monthly price |
| `STRIPE_PRICE_MAX_YEARLY` | Max plan, $2,400/year | Recurring yearly price |
| `STRIPE_PRICE_TOKENS_250` | Starter pack, 250 Tokens, $10 USD | One-time price |
| `STRIPE_PRICE_TOKENS_750` | Builder pack, 750 Tokens, $25 USD | One-time price |
| `STRIPE_PRICE_TOKENS_2000` | Scale pack, 2,000 Tokens, $60 USD | One-time price |

Optional product metadata: `plan_id` of `pro`, `team`, or `max`, and `features` as a JSON string array. Plus keeps the internal `team` key so existing subscriptions stay compatible. Yearly prices are 20% below twelve monthly payments. Token packs are one-time USD purchases: Starter is $10 USD for 250 Tokens ($0.040 per Token), Builder is $25 USD for 750 Tokens (about $0.033 per Token, roughly a 17% volume discount versus Starter), and Scale is $60 USD for 2,000 Tokens ($0.030 per Token, a 25% volume discount versus Starter). Repository scans spend 30 Tokens for Low, 50 Tokens for Mid, and 70 Tokens for High coverage. Store only the Stripe Price IDs in the environment variables above; checkout reads the live amount from Stripe at runtime.

Point a Stripe webhook endpoint at `https://<your-domain>/api/stripe/webhook` and subscribe to:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `customer.subscription.created`
- `customer.subscription.updated`
- `customer.subscription.deleted`
- `invoice.paid`
- `invoice.payment_failed`
- `invoice.payment_action_required`

Enable the Stripe Customer Portal for payment-method updates, invoices, and plan changes. Checkout and portal return URLs use `NEXT_PUBLIC_SITE_URL`.

Webhook handling verifies the raw request body, claims each Stripe `event.id` before any billing work runs, and always resynchronizes subscription state from Stripe so out-of-order events cannot overwrite newer status. Token packs are credited only after a paid Checkout Session matches the configured pack price, quantity, amount, and currency.

The claim is an atomic insert on `event_id`. The first delivery stores the event as `processing`. A second delivery of the same id is skipped when the row is already `processed`, asked to retry when another worker is still `processing`, and allowed to run again when the previous attempt is `failed`. After a successful handler the row becomes `processed`. If processing throws, the row becomes `failed` and Stripe can retry.

If the private schema does not already include webhook idempotency storage, add:

```sql
create table if not exists public.stripe_webhook_events (
  event_id text primary key,
  event_type text not null,
  status text not null default 'processed'
    check (status in ('processing', 'processed', 'failed')),
  claimed_at timestamptz not null default now(),
  processed_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.stripe_webhook_events enable row level security;
```

If the table already exists from an earlier Krythiq release, migrate it before relying on retry-safe claims:

```sql
alter table public.stripe_webhook_events
  add column if not exists status text,
  add column if not exists claimed_at timestamptz,
  add column if not exists updated_at timestamptz;

update public.stripe_webhook_events
set
  status = coalesce(status, 'processed'),
  claimed_at = coalesce(claimed_at, processed_at, now()),
  updated_at = coalesce(updated_at, processed_at, now())
where status is null
   or claimed_at is null
   or updated_at is null;

alter table public.stripe_webhook_events
  alter column status set default 'processed',
  alter column status set not null,
  alter column claimed_at set default now(),
  alter column claimed_at set not null,
  alter column updated_at set default now(),
  alter column updated_at set not null,
  alter column processed_at drop not null,
  alter column processed_at drop default;

alter table public.stripe_webhook_events
  drop constraint if exists stripe_webhook_events_status_check;
alter table public.stripe_webhook_events
  add constraint stripe_webhook_events_status_check
  check (status in ('processing', 'processed', 'failed'));
```

Existing rows become `processed`, which matches the old behavior of recording an event only after a successful handler. Until that migration runs, Krythiq falls back to the original columns: it still inserts the `event_id` before processing, treats a conflict as a duplicate, and deletes the row if processing fails so Stripe can retry.

Keep that table service-role only.

**Missing-table decision:** if `stripe_webhook_events` is absent, Krythiq writes a loud warning log (`stripe.webhook.idempotency_table_missing`) and still processes the event so billing can recover in local or partially migrated environments. Duplicate Stripe deliveries can then send duplicate billing notifications. Token purchase crediting remains idempotent through `credit_token_purchase`. For production, create the table and set `STRIPE_WEBHOOK_REQUIRE_IDEMPOTENCY=true`. With that flag, a missing table returns HTTP 503 so Stripe retries instead of processing without dedupe. `GET /api/health` reports `checks.stripe.idempotency` as `required` or `optional`; it does not probe the database. If marking an event `processed` or `failed` fails after the handler finishes, Krythiq logs `stripe.webhook.idempotency_state_update_failed` at error level with the event id.

### Cloud Terminal tables

Mobile & Cloud Terminal stores hashed `kry_cloud_` tokens and pairing codes in dedicated tables. If the private schema does not already include them, add:

```sql
create table if not exists public.cloud_terminal_tokens (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null,
  token_prefix text not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists cloud_terminal_tokens_user_id_idx
  on public.cloud_terminal_tokens (user_id);
create index if not exists cloud_terminal_tokens_token_hash_idx
  on public.cloud_terminal_tokens (token_hash);
alter table public.cloud_terminal_tokens enable row level security;
revoke all on public.cloud_terminal_tokens from anon, authenticated;

create table if not exists public.cloud_terminal_pairings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token_id uuid not null,
  code_hash text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz
);
create index if not exists cloud_terminal_pairings_user_id_idx
  on public.cloud_terminal_pairings (user_id);
alter table public.cloud_terminal_pairings enable row level security;
revoke all on public.cloud_terminal_pairings from anon, authenticated;
```

Keep both tables service-role only. Do not add policies that let `anon` or `authenticated` roles read hashes.

**Cutover warning:** creating these tables switches Cloud Terminal off the `user_settings.data` fallback. Existing fallback tokens and pairing codes are not copied automatically. If a deployment already stored hashed tokens in settings, migrate those rows into the new tables or plan for users to create new tokens and pair phones again.

**How to tell tables from the fallback:** if those tables are missing, Krythiq stores hashed tokens in `user_settings.data` and writes a structured warning log `cloud.terminal.storage_fallback`. After a signed-in Cloud Terminal request, `GET /api/cloud/tokens` also returns `storageMode` as `tables` or `fallback`. `GET /api/health` does not query the database. For production, create the tables above so token writes no longer share the settings JSON blob.

Fallback writes still serialize per user and compare-and-swap on `user_settings.updated_at`, and a settings save fails with HTTP 503 if those stored secrets cannot be preserved.

Before opening a change, run:

```bash
npm run lint
npm run typecheck
npm run test:unit
npm run build
npm run test:e2e
```


### Connected terminal actions (0.3.0)

Production CLI requests resolve `https://krythiq.dev` to `https://www.krythiq.dev` before attaching credentials. This fixes false “expired” errors caused by cross-host redirects stripping Authorization. Existing saved connections use the canonical origin automatically. Browser authorization now checks the saved credential against the account endpoint before reporting success.

```bash
krythiq tokens                     # alias for token
krythiq tokens --history           # latest 50 account transactions
krythiq tokens --json
krythiq review src/auth.ts         # 15 account Tokens; prompts before upload
krythiq ask "Explain this handler" --file src/auth.ts src/routes.ts  # 10 Tokens
```

Hosted commands use the same authenticated AI routes, action prices, account balance, idempotent reservations, and automatic provider-failure refunds as the UI. `review` uploads one UTF-8 text file up to 4000 bytes; `ask` uploads 1–5 selected files up to 2000 bytes each. Use `--yes` for scripts and `--json` for machine output. Local static scans remain free. These actions require the updated server and its configured Mistral provider; connecting alone does not enable hosted actions on an older deployment.

Each paid request prints a request ID to stderr before submission. After a network interruption, retry with `--request-id <printed-id>` and identical input. The key includes an action/payload digest; a completed retry returns the cached result with no additional charge. Do not change the selected files when recovering an interrupted request. Pending requests return a retryable conflict; refunded requests require a new ID.

The web project now uses `file:backend` for its CLI dependency so `npx krythiq` uses the local build. Run `npm run install:backend` to prepare source checkouts. For a global source installation, build and run `npm install -g ./backend`; verify both `krythiq --version` and `npx krythiq --version`. Registry users can install this release with `npm install -g krythiq@latest`. Apply `20261017020000_cli_session_lifecycle.sql` before deploying the updated server for renewable 90-day terminal authorizations.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, supported Node.js and npm versions, and the checks to run before opening a change.

Please report suspected vulnerabilities privately as described in [SECURITY.md](SECURITY.md). Do not open a public issue for security reports.
