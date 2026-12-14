# Cloudflare runtime and data services

The system separates public requests, staff operations and telemetry into independently deployed services. The storefront and event homepage use Astro and Pages; Backbone owns the public ticketing API and inventory coordinator, while Ops owns staff workflows and queued work.

## Resource responsibilities

| Binding or service | Purpose | Source |
| --- | --- | --- |
| `DB` / D1 | Orders, order items, issued tickets, audit records, task state and synchronization receipts | [Backbone migrations](../../backend/viramayak-backbone/migrations/) |
| `BUCKET` / R2 | Uploaded payment evidence read by authorized staff and OCR jobs | [storefront routes](../../backend/viramayak-backbone/src/routes/storefront.ts) |
| `EVENT_INVENTORY` / Durable Objects | Serialize inventory changes and recover category reservations | [inventory coordinator](../../backend/viramayak-backbone/src/durable-objects/event-inventory-do.ts) |
| `TASK_QUEUE` / Queues | Deliver asynchronous work to Ops | [producer](../../backend/viramayak-backbone/src/lib/queue-producer.ts), [consumer](../../backend/viramayak-ops/src/queue/consumer.ts) |
| `INVENTORY` / service binding | Read coordinated category availability for reporting | [Backbone entrypoint](../../backend/viramayak-backbone/src/index.ts), [collector](../../backend/viramayak-ops/src/lib/summary-collector.mjs) |
| Scheduled Ops handler | Expire reservations and replay unfinished work | [sweeper](../../backend/viramayak-ops/src/sweeper.ts), [entrypoint](../../backend/viramayak-ops/src/index.ts) |

The root [migrations directory](../../migrations/) preserves the earlier storefront schema. Backend migrations are the owning service's evolution, including historical exact-seat structures. Apply migrations against an explicitly selected local or isolated database; do not infer that a similarly named migration in another directory is interchangeable.

## Background delivery

The [transactional outbox](../../backend/viramayak-backbone/src/lib/task-outbox.ts) records work in D1 with the business transition. Queue publication accelerates processing. If publication fails, the scheduled replay can resend unfinished rows. The consumer claims a lease, tracks completed actions separately, applies bounded retries, and retains exhausted failures for inspection. This reduces lost work and duplicate side effects; it does not turn external providers into a single distributed transaction.

## Setup and verification

Provision separate D1, R2, Queue and Durable Object resources for a development environment. Replace the bindings in the [Backbone](../../backend/viramayak-backbone/wrangler.jsonc) and [Ops](../../backend/viramayak-ops/wrangler.jsonc) configurations, including cross-service names. Set the shared signing configuration through the deployment secret store. Install each application's locked dependencies and run its package checks before a dry-run build.

Exercise category availability, concurrent checkout, failed queue publication, replay and expiry using synthetic data. Check both D1 and the coordinator after a recovered operation. The backend test scripts cover category holds, inventory recovery, atomic revocations and outbox behavior. Live invocation logging and provider dashboards are operational evidence; a successful local bundle does not prove a remote binding is healthy.

D1 recovery and R2 evidence recovery are separate operations. A historical D1 restore must not be treated as an R2 restore, and current sales records are not automatically an immutable historical snapshot.
