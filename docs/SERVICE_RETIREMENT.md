# Operational service retirement

Historical retirement record from 2 December 2026, with repository integration status updated on 14 December 2026. The executed items below record prior work; they are not a new live audit.

## Executed

- Removed Backbone and Ops public routes and disabled their public/preview endpoints.
- Removed all operational cron schedules.
- Paused both task queues and detached the Ops consumer.
- Deleted the attendance, standalone summary, observability, Ops and canonical redirect Workers.
- Removed the `www` and `m` redirect routes, as subsequently requested by the user, and detached the payment custom domain from Pages.
- Exported D1 and downloaded all 134 R2 objects to a local backup outside the repository. SQL restoration into an in-memory SQLite database passed integrity checking; every R2 file passed size and SHA-256 verification. Backup data is not committed.
- Deleted both Resend webhooks, the Viramayak sending domain and both Resend API keys.
- Deleted Datadog dashboard (recorded privately); no monitors matched Viramayak.
- Deleted the retired Viramayak Turnstile widget.
- Deleted seven obsolete Pages preview deployments, retaining the active homepage deployment (recorded privately) and production rollback history.
- Sent the requested final Telegram message, removed the bot webhook, and made the bot leave the verifier group.
- Verified the homepage returned HTTP 200 and the retired attendance portal returned HTTP 404.

## Remaining

- DNS records: Wrangler OAuth lacks DNS permissions. A DNS-edit token was requested through the external encrypted vault.
- Backbone Worker and its Durable Object storage are retained with public endpoints and schedules disabled. No Durable Object namespace deletion or storage purge has been performed; alarms/internal bindings require further review.
- D1, R2 and paused queue contents remain preserved in Cloudflare. Queue retention continues to apply.
- Clerk application deletion requires Platform API login; the installed CLI is not authenticated.
- Honeybadger administrative requests return HTTP 403 with the available ingestion credential.
- Gemini, Datadog intake and Telegram bot token revocation require their administrative account interfaces. Removing code or local vault entries would not revoke these provider credentials.
- Cloudflare DNS records still require retirement. The existing static homepage remains live; seven known obsolete Pages previews have been removed.


## Retained

- Static homepage and its existing Pages deployment.
- Static homepage assets in the existing production Pages deployment. Subdomain redirects were subsequently retired at the user's request.
- Complete source in the monorepo, including the attendance portal under `apps/viramayak-attendance`.
- D1 order/attendance data, R2 receipts, Durable Object storage, and queue contents.
- Unrelated `jake-pilot` and `zion-demo` services.

## Prepared shutdown

Disable schedules, workers.dev endpoints and preview endpoints for `viramayak-backbone`, `viramayak-ops`, `viramayak-observability`, `ticket-summary-portal` and `viramayak-attendance`. Remove Backbone/Ops routes plus the old `tickets.viramayak.live/*` redirect. Pause delivery for `viramayak-tasks` and `viramayak-tasks-dlq`.

This stops purchasing, staff operations, attendance access, scheduled work and telemetry collection. It does not delete Worker scripts, databases, buckets, Durable Object classes or queue messages. Queue retention still applies while delivery is paused. Internal service bindings and Durable Object alarms need a separate audit before claiming all execution has stopped.

## Pages deployment boundary

The consolidation branch is merged into main. Cloudflare Pages Git source was disconnected on 14 December 2026, and the active deployment was verified unchanged. GitHub validation remains manual and disabled remotely. The source remains useful as an engineering record after operational retirement.

## Follow-up

After shutdown, verify live routes, schedules, workers.dev settings and queue delivery. Check homepage responses and static assets. Review Honeybadger/Datadog monitoring, Resend and Google Apps Script integrations to stop expected missing-job alerts and obsolete feeds. Preserve order records and historical evidence. Do not delete old GitHub repositories or local clones until source preservation and remote backups are verified.
