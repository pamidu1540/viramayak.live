# Resend email and digital ticket delivery

Approved orders produce digital passes that customers can view, print or download. Transactional email is a separate delivery channel for the same issued-ticket records. Rejection and grace-period templates communicate the next action without issuing an approved pass.

## Delivery pipeline

1. An order transition records asynchronous actions in the transactional outbox.
2. The [Ops consumer](../../backend/viramayak-ops/src/queue/consumer.ts) claims the task and checks the current order state.
3. Confirmation generation reads committed `issued_tickets` rows from D1, then creates a PDF using the [ticket engine](../../backend/viramayak-ops/src/engines/ticket-pass-engine.ts).
4. [sendResendEmail](../../backend/viramayak-ops/src/lib/cloudflare.ts) submits the HTML and Base64 PDF attachment to Resend with a bounded request timeout and optional idempotency key.
5. Task action receipts and email synchronization logs support retries and duplicate suppression. Delayed rejection jobs recheck the current status before sending.

The engines use `pdf-lib` and `uqr`. Shared rendering also exists in the [storefront ticket engine](../../src/lib/ticket-pass-engine.ts), [Backbone engine](../../backend/viramayak-backbone/src/engines/ticket-pass-engine.ts) and [print route](../../src/pages/tickets/print.astro). These copies need parity review when changing ticket content. Category admission is the current user-facing model; historical optional seat fields remain compatibility data.

## Provider setup

Configure a sending domain in Resend and complete the provider's DNS verification. The source sender and reply-to are event-domain addresses in `cloudflare.ts`; update them for a separate deployment. Supply `RESEND_API_KEY` only to the Worker environments that send mail. The provider key's ability to send does not establish permission to read delivery records.

Delivery telemetry uses an independent `RESEND_WEBHOOK_SECRET` in the observability Worker. Register `POST /webhooks/resend` only after the receiver is configured and authenticated test events are accepted. Its raw-body Svix signature verification rejects invalid or stale requests before forwarding a sanitized event to Datadog. See [observability](observability.md).

## Verification and recovery

Run ticket-engine, email preview and queue/outbox tests with synthetic orders. Visually inspect generated PDFs for category, quantity, QR readability, page overflow and print output. Provider acceptance, webhook delivery and actual recipient delivery are distinct checks. A local rendering test establishes none of the latter by itself.

For failed delivery, inspect the task/action receipt and current order status before retrying. Preserve idempotency keys and committed ticket identity. Never approve or recreate an order solely to resend its email. Test sending must use an explicitly authorized recipient; source verification does not require contacting a customer.
