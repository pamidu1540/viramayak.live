# System overview

VIRAMAYAK is an event website and ticket operations system built for the VIRAMAYAK music event. It combines public discovery, category-based purchasing, receipt review, digital pass delivery, counter sales, gate admission and sales reporting. This repository preserves the production engineering work after operational service retirement; code availability is not evidence that a service is currently running.

## User workflows

Visitors discover the event, performers and related event material on the homepage. The ticket storefront authenticates customers, accepts ticket categories and quantities, creates a recoverable order and collects bank-transfer receipt evidence. Checkout recovery keeps the existing booking rather than creating a second order after a refresh or uncertain upload response.

Staff use the verification cockpit to inspect receipts, request OCR assistance, approve or reject an order and review background delivery results. The POS issues category quantities directly with staff authorization and replay protection. Approved orders produce signed digital passes and email attachments. The Android app checks each pass online or against a downloaded registry, then reconciles offline admissions after reconnecting. The attendance and sales portals show their respective operational views.

## Implemented capabilities

| Capability | Source evidence | Boundary |
| --- | --- | --- |
| Event homepage, responsive assets and souvenir viewer | [Homepage app](../apps/viramayak-website), [root pages](../src/pages) | Public content; media distribution rights require review |
| Clerk authentication and checkout recovery | [Authentication helpers](../src/lib/checkout-auth.ts), [checkout client](../src/scripts/tickets.ts) | Server identity and ownership checks protect order data |
| Turnstile booking verification | [Server verifier](../backend/viramayak-backbone/src/lib/turnstile.ts), [integration guide](../TURNSTILE_INTEGRATION.md) | Booking requires valid server-verified action and hostname |
| Category quantities, pricing and capacity | [Storefront routes](../backend/viramayak-backbone/src/routes/storefront.ts), [inventory coordinator](../backend/viramayak-backbone/src/durable-objects/event-inventory-do.ts) | Server validates stock and prices; no assigned seat is required |
| Receipt evidence and Gemini OCR | [OCR engine](../backend/viramayak-ops/src/lib/ocr.ts), [review routes](../backend/viramayak-ops/src/routes/admin.ts) | R2 stores evidence; OCR assists manual approval |
| PDF passes and Resend email delivery | [Pass engine](../backend/viramayak-ops/src/engines/ticket-pass-engine.ts), [delivery helpers](../backend/viramayak-ops/src/lib/cloudflare.ts) | Credentials remain in server bindings; delivery is background work |
| Telegram verification alerts | [Notifier](../backend/viramayak-backbone/src/lib/telegram.ts), [message updates](../backend/viramayak-ops/src/lib/telegram-notifications.ts) | Pending alerts and decision updates use stored message state |
| Staff cockpit and category POS | [Ops source](../backend/viramayak-ops/src), [POS route](../backend/viramayak-ops/src/routes/pos.ts) | Cloudflare Access identity plus purpose-scoped staff sessions |
| Durable background tasks | [Outbox](../backend/viramayak-ops/src/lib/task-outbox.ts), [consumer](../backend/viramayak-ops/src/queue/consumer.ts), [sweeper](../backend/viramayak-ops/src/sweeper.ts) | D1 task records, retries, action receipts and queue processing |
| Android online/offline admission | [Gate API](../backend/viramayak-backbone/src/routes/gate.ts), [Android repository](../mobile/viramayak-gatepass/source/app/src/main/java/com/example/domain/GateRepository.kt) | Signed passes, local registry and reconciliation; independent offline scanners cannot ensure global uniqueness |
| Gate attendance dashboard | [Attendance Worker](../apps/viramayak-attendance/worker/access.mjs) | Gate-scoped sessions and a supervisor view |
| Sales reporting and revoked-order accounting | [Summary collector](../ticket-summary/worker/summary.mjs), [regression checks](../ticket-summary/test-summary.cjs) | Current approved sales are grouped by approval date; this is not historical database time travel |
| Revocation and inventory recovery support | [Revocation regression](../backend/viramayak-backbone/scripts/test-atomic-revocations.cjs), [recovery regression](../backend/viramayak-backbone/scripts/test-inventory-recovery.cjs) | Revocation bookkeeping, released capacity and audit consistency must agree |
| Disaster recovery mirror and restore tooling | [DR guide](../DR_SCRIPT_EVALUATION.md), [restore tool](../backend/viramayak-backbone/scripts/restore_from_dr_sheet.cjs) | Sensitive exports and recovery credentials stay outside the repo |
| Honeybadger error reporting and job check-ins | [Backend reporting](../backend/viramayak-ops/src/lib/honeybadger.ts) | Redacted diagnostic context and cron completion monitoring |
| Datadog metrics and Resend delivery telemetry | [Exporter](../services/viramayak-observability/src/index.mjs), [normalization](../services/viramayak-observability/src/normalize.mjs) | Provider configuration and actual intake require separate verification |
| SEO, sitemap and IndexNow submission | [Indexing guide](SEO.md), [submission tool](../scripts/submit-indexnow.mjs) | Search engines control crawling, indexing and result presentation |
| Maintenance responses and cache rules | [Maintenance guide](../MAINTENANCE_MODE.md), [cache guide](../backend/viramayak-backbone/CACHE_POLICY.md) | Static source settings do not prove live dashboard configuration |

## Storage and service responsibilities

Cloudflare Workers host the backend and operations APIs. D1 holds orders, issued tickets, task state and audit records. The inventory Durable Object coordinates inventory access, and R2 holds uploaded evidence and registry snapshots. Queues transport background work; the transactional outbox keeps task intent with the order transition. Astro builds the website and staff interfaces; the Android client uses a local Room database for its offline registry and pending admissions.

Read the [application boundaries](../MONOREPO.md) and [integration guides](integrations/README.md) for build ownership and provider setup. Deployment identifiers and private contacts are intentionally supplied through configuration.

## Source state and remaining work

The bank-transfer receipt workflow is implemented. A hosted payment-gateway overlay was investigated as a future milestone; this repository does not establish a completed OnePay integration. Do not present it as a supported checkout method without implementation and validation evidence.

Operational services were retired while source and recovery data were retained; the [retirement record](SERVICE_RETIREMENT.md) distinguishes recorded actions from unresolved provider-side work. The retained homepage deployment was preserved when Git deployment was disconnected. The reviewed clean source is now public under MPL-2.0; [repository status](REPOSITORY_STATUS.md) describes its separation from the private authoring archive, and [release review](PUBLIC_RELEASE.md) records the preparation checks.
