# Inbound webhooks

Krythiq can receive signed events from GitHub, Stripe, and internal systems, then route them into the same processing pipeline.

Outgoing scan and workspace webhooks are unchanged. Keep sending Stripe billing events to `/api/stripe/webhook`. That endpoint still owns Stripe signature checks and idempotency.

## Endpoints

| Endpoint | Purpose |
| --- | --- |
| `POST /api/webhooks/github` | GitHub repository events |
| `POST /api/webhooks/stripe` | Optional unified Stripe ingest |
| `POST /api/webhooks/internal` | Signed Krythiq system events |
| `POST /api/webhooks?source=github` | Same pipeline, source in the query string or `X-Krythiq-Webhook-Source` |
| `GET /api/webhooks/events` | Admin-only activity list |
| `POST /api/webhooks/events/[id]/retry` | Admin-only retry for a failed event |
| `POST /api/stripe/webhook` | Existing Stripe billing webhook |
| `POST /api/webhooks/retry` | Existing retry for outgoing user webhooks |

## Environment variables

```
GITHUB_WEBHOOK_SECRET=
INTERNAL_WEBHOOK_SECRET=
STRIPE_WEBHOOK_SECRET=
```

GitHub and internal ingest fail closed when their secrets are missing. Stripe ingest uses the existing Stripe webhook secret.

## Security

- GitHub: `X-Hub-Signature-256` HMAC-SHA256, compared in timing-safe code
- Stripe: Stripe signing secret verification
- Internal: `X-Krythiq-Webhook-Signature` HMAC-SHA256, or `Authorization: Bearer <INTERNAL_WEBHOOK_SECRET>`
- Invalid signatures return 401. Tampered or malformed payloads return 400.
- The ingest endpoints are rate limited.

## Event routing

Incoming payloads are normalized to:

```
{ id, source, type, deliveryId, receivedAt, payload }
```

| Normalized type | Workflow action |
| --- | --- |
| `repo.connected` | Prepare or register a sandbox |
| `repo.push` | Queue a repository scan |
| `repo.pull_request` | Queue pull request analysis |
| `jit.requested` | Record a just-in-time access request |
| `stripe.invoice.paid` | Sync the team plan and limits |
| anything else | Log the event and mark it processed |

Duplicate delivery IDs are skipped. Transient failures retry with bounded exponential backoff. Status moves through `received` → `processing` → `processed` or `failed`.

## Storage

When `SUPABASE_SERVICE_ROLE_KEY` is set and the table exists, events are stored in `inbound_webhook_events`. Public clones and local setups without that table keep a process-local memory store so the pipeline still works.

SQL files are private in this repository. Apply this table in the private schema:

```
create table if not exists public.inbound_webhook_events (
  id text primary key,
  source text not null,
  event_type text not null,
  delivery_id text not null,
  status text not null,
  attempts integer not null default 0,
  error text,
  payload jsonb,
  result jsonb,
  received_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  processed_at timestamptz
);

create unique index if not exists inbound_webhook_events_delivery_idx
  on public.inbound_webhook_events (source, delivery_id);

alter table public.inbound_webhook_events enable row level security;
```

Keep the table service-role only. Do not add a public read policy.

## Observability

Platform administrators can open Settings → Webhooks to see recent inbound events, status, errors, and a Retry button for failed deliveries.
