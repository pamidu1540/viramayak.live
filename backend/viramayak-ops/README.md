# VIRAMAYAK Operations Worker

Receipt OCR keeps a manual-review fallback while temporary provider timeouts,
HTTP 408/429 and server failures remain eligible for the existing durable outbox
backoff. After at most four task attempts, OCR retains that fallback and reports
exhaustion. Authentication failures are not retried. Receipt replacement or a
completed review stops obsolete OCR work; saved email/DR action receipts are
preserved so an OCR retry does not resend completed actions.

Use `pnpm run deploy` for the shared local deployment pipeline and `pnpm run deploy:status`
for source/deployment status. See [local deployment documentation](../../docs/LOCAL_DEPLOYMENT.md).

This Worker serves the staff payment-verification Cockpit and POS, staff APIs, the `viramayak-tasks` queue consumer, and the scheduled order-expiry sweep. Example deployment routes and bindings are declared in `wrangler.jsonc`.

## Caching

Staff APIs, HTML, PDFs and payment evidence are private/no-store. Generated JS/CSS URLs carry SHA256 versions and use private immutable browser caching; unversioned assets revalidate with ETags. UI sync scripts generate the versions automatically. See [the stack cache policy](../viramayak-backbone/CACHE_POLICY.md) for lifetimes and rollout. Staff polling intervals are unchanged.

## Cockpit source and build flow

- `src/cockpit.html` is the Cockpit document and accessible dialog markup.
- `src/cockpit-client.js` contains browser behavior. The Worker serves it from the same Access-protected host at `/cockpit.js`.
- `src/cockpit-tailwind.css` is the Tailwind input. The build compiles it with the local Tailwind CLI to `dist/cockpit.css`, which the Worker serves at `/cockpit.css`; no browser-side Tailwind compiler is used.
- `scripts/sync-cockpit.cjs` embeds HTML, JS, and compiled CSS into generated TypeScript bundles. Edit the source files, not the generated bundles.
- The POS document is authored in Astro at `src/pages/index.astro`. `scripts/build-pos-astro.cjs` renders it to the checked-in `src/pos.html` so the Ops Worker can serve it on the existing Access-protected POS host. Browser behavior is in `src/pos-client.js`, and styles are compiled from `src/pos-tailwind.css`.
- `pnpm run sync:ui` regenerates both Worker UI bundles. Wrangler runs `scripts/build-ui.cjs` before every deployment, including direct CLI deploys. Missing Astro is a build error. Use `pnpm install --frozen-lockfile` after cloning.

## POS category and count selection

The checked-in POS uses category cards with an integrated ticket count control. No auditorium map or separate count tab is shown. Category issuance accepts up to 20 passes per transaction, checks active categories and authoritative inventory, and retains request replay protection. New requests use category quantities only; legacy seat-allocation payloads are rejected.

Regenerate `src/pos-html.ts` when changing the client so its embedded script and SHA256 asset URL match the source. The category-and-count interface replaces the earlier map-based selector and uses seat-free ticket rendering.

## Local development and checks

Use the Node and package-manager versions declared in `.node-version` and `package.json`, then install from this component directory. Wrangler and TypeScript versions are pinned by its manifest and lockfile. The encrypted workspace vault is external to this repository; set `VIRAMAYAK_VAULT_SCRIPT` only for helper scripts that need it.

Use the installed project dependencies and confirm the Wrangler binding mode before exercising write paths. Production and local D1/R2/Queue resources must not be confused.

```sh
pnpm run sync:ui
pnpm run check
pnpm run lint
pnpm test
pnpm run dev
```

The approval flow is intentionally stateful: it claims an order lease, validates the review decision, and atomically commits the order transition, issued tickets, and category inventory in a D1 batch. POS issuance validates server-side pricing and atomically guards category inventory, order creation, and ticket issuance in one D1 batch. Avoid tests against production data; use local fixtures for decision, duplicate-submission, and lock-expiry cases.

## Access and session boundaries

- Cockpit APIs require the payment host's signed Cloudflare Access assertion and a cockpit-purpose verifier PIN session bound to that identity.
- POS APIs, including legacy `/api/admin/pos/*` aliases, run on the POS host and require its signed Access assertion and a POS-purpose PIN session. Request-body identity values are not an authorization source.
- Session cookies are HTTP-only, secure on production hosts, `SameSite=Lax`, and expire after eight hours.
- Protected order, slip, OCR, lock, and decision APIs must retain server-side gate checks. The frontend is not an authorization boundary.
- Secrets such as PINs and ticket signing keys must come from Worker environment bindings, never source or generated UI.

Staff sessions use purpose-scoped version 2 signatures. After upgrading from unscoped sessions, staff must enter their PIN once again; customer Clerk sessions are unaffected. Approval checks persisted category quantities and issues passes without requiring seat rows, labels, or seat numbers. Historical records and the existing DO/D1 bindings remain intact. A receipt replaced during on-demand reading returns `RECEIPT_CHANGED` without saving the older result.

## Queue behavior

### Bounded outbox cleanup

The replay cron selects at most 20 exhausted task IDs before marking them failed,
one primary-key update at a time. Each update rechecks attempts, status and lease
expiry; an idle tick performs no cleanup writes. This replaces the unbounded
status-changing UPDATE implicated in Honeybadger fault 135188539 (`SQLITE_NOMEM`).
The live inspection found only 65 completed tasks, so it does not establish that
backlog size caused Cloudflare's memory failure. Memory errors remain reported
and are not classified as retryable transient errors.

Backbone owns the additive migration `0021_outbox_exhausted_cleanup_index.sql`,
which covers the exhausted-task lookup without loading message bodies. Apply it
to the intended D1 environment during rollout; the code also works with the old
index. `node scripts/test-task-outbox.cjs` checks bounded cleanup, idle ticks,
concurrent lease/completion changes, index selection and retry classification.

### Cron check-in monitoring

When scheduled with the documented cadence, the Ops cron runs every three minutes (`*/3 * * * *`, UTC) and reports to Honeybadger after outbox replay and order expiry work finish. Both successful and failed runs send a check-in; failures also produce an error notice. A check-in's `status: "error"` payload does not trigger a missing alert: missing/recovery alerts track delivery timing, independently of job success.

Configure the existing Honeybadger monitor to match this cadence: a simple report period of `3 minutes`, or the matching cron expression in UTC, with a recommended `2 minutes` grace period for scheduler delay, job runtime, and check-in delivery. This is an operator configuration recommendation, not a setting applied by Worker deployment. Do not add another monitor using the same credential.

Check-in delivery retries timeouts, network errors, HTTP 408/429, and server errors up to three total attempts, with a fresh 10-second timeout and exponential backoff on each attempt. Other HTTP client errors stop immediately. `[HONEYBADGER_CHECKIN_DELIVERED]`, `[HONEYBADGER_CHECKIN_RETRY]`, and `[HONEYBADGER_CHECKIN_FAILED]` distinguish delivery from `[OPS_CRON_COMPLETE]`. Check-in IDs and URLs are credentials and must never be logged. The regression check is `node scripts/test-checkin-delivery.cjs`.

`GET /api/admin/orders/pending` accepts bounded `status`, `category`, `search`, `page`, and `pageSize` parameters. The response includes the filtered page, total result count, and global dashboard statistics. The scheduled Worker sweep is the authoritative expiry cleanup; reading or paging the queue must not launch a sweep.

Relevant implementation lives in `src/routes/admin.ts`, `src/index.ts`, `src/sweeper.ts`, and `src/lib/crypto.ts`. Keep API contracts and migrations synchronized with the other VIRAMAYAK services when fields or status transitions change.

The queue, dashboard counts, and activity feed are limited to online orders with a submitted receipt. POS sales, incomplete uploads, expired reservations, and expired re-upload windows are excluded. `src/lib/cockpit-scope.ts` defines the shared SQL scope. Only `UNDER_REVIEW` rows have `reviewable: true`; approved and rejected history and active re-upload windows open as read-only views. An order that leaves the queue returns `ORDER_NOT_REVIEWABLE` with `refreshQueue: true`; the client refreshes without displaying an expired-order alert. The review endpoint returns current order details so the browser does not reopen a stale cached receipt.

## Recovery and current security boundaries

Staff identity requires cryptographic verification of the Cloudflare Access JWT and the routed app audience, then a PIN session bound to that email. Both Workers use private/no-store for personalized JSON. Backbone owns the shared schema; inspect its current migration files and the target database's applied migration list before deployment. Inspect the complete migration directory; a dated note or migration number alone does not show what a particular environment still needs. The authenticated `/api/admin/background-tasks` endpoint exposes task status counts without message payloads. Failed work remains in D1 after eight processing attempts; per-action receipts preserve completed work during retries. The transport DLQ is `viramayak-tasks-dlq`. See the dated Backbone release and rollout records for manual replay and recovery details.

## Telegram approval updates

Backbone sends pending-order alerts; Ops edits those alerts after the approval transaction commits. Both Workers must independently have `TELEGRAM_NOTIFICATIONS_ENABLED=true` and the same `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` secrets. Configure secrets through the encrypted workspace vault and Wrangler stdin, never source files. Sharing D1 does not share Worker environment bindings. Without the Ops enable flag, approval notifications are skipped; without its credentials, Telegram calls fail. The shared `orders.telegram_message_id` and `telegram_chat_id` identify the original alert. Temporary edit failures are reported without sending duplicate messages; a confirmed deleted or uneditable message permits replacement. `node scripts/test-telegram-approval.cjs` checks the deployment flag and edit behavior using mocked Telegram calls.

## Category and quantity counter sales

The POS uses category and quantity controls, up to 20 passes per sale across categories. `POST /api/pos/issue` accepts `items: [{ categoryId, quantity }]`. It rechecks active categories, uses server prices, and decrements all category counts in one guarded D1 transaction with the order, issued passes, normalized items, and outbox event. These sales have no assigned seats and require no seat inventory lease. Seat-ID payloads are rejected. The separate legacy map preview file and route have been removed. Retries use the same idempotency key; a changed category/count request cannot reuse an issued sale. The new regression test is `node scripts/test-pos-category-issuance.cjs`.
