# Viramayak observability exporter

Source for a bridge from Cloudflare metrics and signed Resend delivery events to Datadog US5. See [FEED-ROLLOUT.md](FEED-ROLLOUT.md) for the deployment checklist.

## Feeds

- Cloudflare GraphQL every five minutes: Worker runtime outcomes, CPU/wall p95, D1 usage/latency, Queue backlog and R2 operation groups. Queries are bounded to Viramayak resources. CPU/wall microseconds are converted to milliseconds; counts carry a 300-second interval.
- Collector health: `viramayak.telemetry.collector_success` is a current-time gauge emitted after a successful export. Missing health samples remain missing. Scheduled failures are logged and rejected rather than silently reported as successful.
- Resend: raw Svix HMAC verification, five-minute timestamp tolerance, streaming 256 KiB body limit, seven allowed lifecycle event types. Customer details, message bodies and identifiers are discarded. Delivery-event counters are event counts; webhook retries can repeat events, so they are not unique-email totals.
- Tail handler: privacy filters are available in source; producer attachment is deployment configuration. Tail Workers require Workers Paid or Enterprise; configure attachment according to your deployment plan.

## Credentials

Use the workspace DPAPI vault and Wrangler stdin. Runtime bindings: DATADOG_API_KEY, CLOUDFLARE_ANALYTICS_TOKEN, RESEND_WEBHOOK_SECRET. No business database binding is present. `GET /health` reports configuration readiness without exposing values; it does not replace upstream intake verification.

## Verification and rollout

```pwsh
node --test test/normalize.test.mjs
& ..\..\backend\viramayak-backbone\node_modules\.bin\wrangler.cmd deploy --dry-run
pwsh -File .\connect-feeds.ps1
pwsh -File .\verify-feeds.ps1
```

The connection script reuses an existing exact-match receiver and keeps the webhook secret encrypted in the vault. The verification script sends real analytics and a telemetry diagnostic, checks signature enforcement, and creates no email or order. It never writes plaintext secret files.

Use `complete-email-cutover.ps1` only after the receiver and intake pass verification. Confirm the destination and credential rotation status for your deployment before enabling delivery.
