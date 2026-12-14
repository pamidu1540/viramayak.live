# Honeybadger and Datadog observability

Honeybadger captures application failures and job health. Datadog receives infrastructure metrics and normalized event telemetry. The two integrations answer different operational questions and are implemented separately.

## Honeybadger

The [browser layout](../../src/layouts/Layout.astro) configures the browser client, identifies builds, filters expected noise and sanitizes context. Worker reporting lives in the [Backbone](../../backend/viramayak-backbone/src/lib/honeybadger.ts) and [Ops](../../backend/viramayak-ops/src/lib/honeybadger.ts) adapters. They remove sensitive fields, strip URL query strings and bound nested context before sending. Explicit expected conflicts and user cancellation can be excluded without suppressing every HTTP authentication or server failure.

Worker configuration uses `HONEYBADGER_API_KEY`, `HONEYBADGER_ENVIRONMENT`, optional revision metadata and `HONEYBADGER_CHECKIN_ID`. The browser uses `PUBLIC_HONEYBADGER_API_KEY` and public revision configuration. The Ops scheduled handler reports sweeper/replay failures and check-in health. A missing monitoring key is logged without blocking business requests.

## Datadog exporter and Resend events

The [observability Worker](../../services/viramayak-observability/src/index.mjs) queries bounded Cloudflare analytics windows for Worker outcomes, CPU/wall time, D1 usage, Queue backlog and R2 operations. It emits normalized metrics and a collector-health gauge. A failed collection is logged and rejected, rather than represented as a successful empty sample. The source uses a US5 intake; changing regions requires reviewing the actual endpoint constants, not only the site variable.

`POST /webhooks/resend` verifies raw-body Svix signatures, enforces timestamp and body-size bounds, permits recognized event types, and discards customer details before forwarding lifecycle logs. Webhook retries may repeat events, so these counters are not unique-email totals. Tail normalization exists, but producers are not automatically attached by this repository.

Configure `DATADOG_API_KEY`, `CLOUDFLARE_ANALYTICS_TOKEN`, `RESEND_WEBHOOK_SECRET`, and the resource identifiers required by the exporter. Keep intake and analytics credentials private. The [feed setup](../../services/viramayak-observability/connect-feeds.ps1), [verification](../../services/viramayak-observability/verify-feeds.ps1) and [cutover](../../services/viramayak-observability/complete-email-cutover.ps1) scripts are retained operational tooling; inspect their effects before running them.

## Verification

Run [normalization tests](../../services/viramayak-observability/test/normalize.test.mjs), backend service-observability tests and browser notice-filter checks. Confirm signature rejection, customer-data redaction, timeout/retry behavior and failure visibility. Health endpoints report configuration readiness; they do not prove successful provider intake. Never send a real customer's receipt, token or address in a diagnostic event.

The retirement record documents removed services and integrations. Prior credential exposure requires provider-side rotation confirmation independently of source cleanup.
