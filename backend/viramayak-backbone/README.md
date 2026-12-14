# VIRAMAYAK Backbone Worker

Use `npm run deploy` for the shared local deployment pipeline and `npm run deploy:status`
for source/deployment status. See [local deployment documentation](../../docs/LOCAL_DEPLOYMENT.md).

This Worker serves the storefront APIs, inventory Durable Object, D1 order records, R2 receipt uploads, and background task producer. The Ops Worker serves the staff Cockpit and POS. Both Workers bind the same D1 database and task queue; routes and bindings are in `wrangler.jsonc`.

## Development toolchain

Use the Node and npm versions declared in this package's `.node-version` and `package.json`, then run `npm ci`. The package lock is independent from the website and Ops packages. The workspace vault remains outside this repository; set `VIRAMAYAK_VAULT_SCRIPT` to its local script path when running credential helpers.

## Caching

Anonymous categories, layout and seat snapshots use `src/lib/public-cache.ts` with 60-second, 24-hour and 2-second edge lifetimes. Booking decisions use live inventory; personal APIs and PDFs are private/no-store. See [the stack cache policy](CACHE_POLICY.md) for browser lifetimes, freshness bypasses, invalidation and rollout.

## Google Sheets disaster recovery mirror

The Worker signs Apps Script requests with `GOOGLE_FORM_HMAC_SECRET`. The bound Apps Script project must have the identical value in its `DR_HMAC_SECRET` Script Property. Store the key in the workspace vault, then configure it as a Wrangler secret on both Backbone and Ops. Do not place the key in source files or `.dev.vars`.

From the workspace root, `pwsh -File backend/viramayak-backbone/scripts/check-dr-ping.ps1` makes a signed read-only check using the vault. `success=True` confirms the endpoint and Script Property agree. `Unauthorized request` indicates a missing or different Apps Script property, or a web app deployment that has not picked up the change. D1 `dr_sync_logs.status` records `SYNCED`, `CONFIGURATION_ERROR`, and remote failures for operational review.

## Checkout and receipt flow

Successful receipt submissions add a Telegram verifier alert to the same durable outbox transaction as OCR and DR sync. Ops retries transient delivery failures; the order submission itself remains independent. Configure `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` as Worker secrets; `TELEGRAM_NOTIFICATIONS_ENABLED` controls delivery. See [Telegram notifications](TELEGRAM_NOTIFICATIONS.md) for setup and failure behavior.

Booking creation also requires server-verified Turnstile action `booking_create`. Configure `TURNSTILE_SECRET` as a Worker secret and `TURNSTILE_HOSTNAMES` as exact production frontend hostnames. See [Turnstile integration](../../TURNSTILE_INTEGRATION.md) for token lifecycle, secret recovery, deployment order, and validation status. Missing configuration fails closed; configure the binding before deploying enforcement.

`POST /api/order/create` verifies Clerk identity, validates category quantities and commits capacity, a `PENDING_UPLOAD` order, normalized items and outbox work together in D1; new bookings do not assign seat numbers. The returned upload token authorizes the receipt step. `POST /api/order/upload-slip` stores the receipt in R2 and moves the order to `UNDER_REVIEW`; if the D1 transition fails, it removes the newly uploaded R2 object. The Cockpit later approves or rejects the order through the Ops Worker.

Run `npm run check` and the existing boundary tests before deployment. Use local D1 fixtures for write-flow checks; production read-only queries can inspect inventory, `dr_sync_logs`, and referential integrity without creating customer records.
