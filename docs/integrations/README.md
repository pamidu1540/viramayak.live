# Service integrations

This catalogue describes the integrations retained in the production source. It records what each service does, where it is implemented, which configuration it needs, and how to verify it. Configuration names are included; operational values, customer records and provider credentials are excluded.

| Integration | Responsibility | Implementation |
| --- | --- | --- |
| [Cloudflare](cloudflare.md) | Hosting, API execution, inventory coordination, database, receipt storage and background delivery | Workers, Pages, D1, Durable Objects, R2 and Queues |
| [Clerk and staff access](authentication.md) | Customer sessions, ownership checks, staff identity and station access | Astro integration, verified JWTs, Cloudflare Access and signed station sessions |
| [Resend and ticket delivery](email-and-pdf.md) | Transactional email, PDF attachments and delivery events | Queue consumer, ticket engines and signed webhook receiver |
| [Telegram](telegram.md) | Verifier alerts and order decision updates | Pending-order outbox action and notification helpers |
| [Gemini](receipt-ocr.md) | Receipt extraction to assist manual verification | Bounded image processing, model fallbacks and deferred retries |
| [Honeybadger and Datadog](observability.md) | Error reporting, background job health, runtime metrics and delivery telemetry | Browser/Worker instrumentation and observability exporter |
| [Google Sheets recovery log](disaster-recovery.md) | Secondary transaction records outside the primary database | Signed Apps Script requests, synchronization receipts and recovery tooling |
| [Turnstile, SEO and IndexNow](web-platform.md) | Booking bot checks, search discovery, social previews and browser caching | Server token validation, metadata, public crawler files and submission tool |

Related documents: [configuration examples](configuration.md), [system architecture](../architecture/README.md), [project overview](../PROJECT_OVERVIEW.md), [API reference](../../API_CONTRACT.md), [deployment guide](../LOCAL_DEPLOYMENT.md), and [retirement record](../SERVICE_RETIREMENT.md).

## Deployment state and reproducibility

Service retirement is part of the operational history. Retaining an integration in source does not imply that its provider account, DNS records, keys, webhook or Worker is currently active. The retirement record lists the last recorded shutdown work; verify the provider state before reactivation.

The repository's resource identifiers and environment examples are templates. Complete application setup also requires configuring provider accounts, routes, authorization policies and secrets outside Git. Local test results establish code behavior, not current upstream delivery or account readiness.

OnePay was investigated as a possible payment-gateway milestone. No OnePay implementation is present in this source tree; the implemented customer payment flow uses bank-transfer evidence and staff approval. WhatsApp support uses visitor-facing contact links rather than an automated messaging service.
