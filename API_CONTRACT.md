# VIRAMAYAK API reference

This is a source-oriented route map for the checked-in implementation. It describes route ownership and broad purpose; inspect the linked handlers for exact request fields, validation, status transitions, response shape, and authorization. Do not treat old sample prices, PINs, emails, seat counts, or sample payloads as current configuration.

## Routing and ownership

Public API routes are handled by `backend/viramayak-backbone` and use the configured public API routes. Staff API routes are implemented by `backend/viramayak-ops`, served on the payment/POS hostnames; Backbone redirects legacy admin/POS calls. The static Astro website calls these APIs from the browser. The Android gate client uses the gate endpoints.

For architecture and shared-resource bindings, see [application boundaries](MONOREPO.md). For local development and scripts, see [README.md](README.md).

## Backbone route inventory

Implementation: [`backend/viramayak-backbone/src/routes/storefront.ts`](backend/viramayak-backbone/src/routes/storefront.ts), [`seats.ts`](backend/viramayak-backbone/src/routes/seats.ts), [`gate.ts`](backend/viramayak-backbone/src/routes/gate.ts), with dispatch and gateway behavior in [`index.ts`](backend/viramayak-backbone/src/index.ts).

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health`, `/api/health` | Worker and D1/R2 binding health information; returns `503` with `status: "degraded"` if D1 is unavailable or R2 is unbound |
| GET | `/api/tickets/categories`, `/api/categories` | Ticket category and availability data |
| POST | `/api/order/checkout-draft` | Private, nonblocking trace of an unfinished checkout. Requires Clerk bearer JWT; captures displayed reference, entered contact details and category quantities, with server-calculated prices. Returns `202 { success: true, saved: boolean }`; `saved: false` defers capture for retry. Does not create orders, reserve stock, acknowledge payment, or affect pending-review counts. Requires Backbone migration 0023. |
| POST | `/api/order/create`, `/api/orders/create` | Create an order/reservation. Requires Clerk bearer JWT and a fresh `cf-turnstile-response` JSON field verified for action `booking_create` and an approved frontend hostname. Optional user-scoped `idempotencyKey` recovers a reservation after a lost response. Returns an upload capability whose SHA-256 digest is stored on the order. See `TURNSTILE_INTEGRATION.md` for required bindings and rollout. |
| POST | `/api/order/upload-slip`, `/api/orders/upload-slip` | Submit payment evidence. Requires the order's upload capability or the matching verified Clerk bearer JWT; multipart body is size-bounded and image bytes must match JPEG, PNG, or WebP signatures. |
| GET | `/api/order/status`, `/api/orders/status` | Read an owned order by reference or ID; requires owner JWT in an Authorization bearer header |
| GET | `/api/order/user-orders`, `/api/orders/user-orders` | List orders for the authenticated Clerk user; identity comes from the Authorization bearer JWT |
| GET | `/api/tickets/pdf` | Generate PDF for an owned, approved order; requires owner JWT in an Authorization bearer header |
| GET | `/api/stadium-base` | Venue layout base data |
| GET | `/api/live-updates` | Public seat/inventory delta data; exposes seat IDs, status, and expiry only (no hold capability or order ID) |
| POST | `/api/seats/lock`, `/api/seats/hold` | Acquire a seat hold/lock |
| POST | `/api/seats/release` | Release a seat hold/lock |
| GET | `/api/seats/map` | Compatibility seat-map endpoint |
| GET, POST | `/api/gate/query` | Gate ticket lookup; POST can admit a ticket. A station PIN header is required. GET is read only. |
| GET | `/api/gate/sync` | Download data for offline gate use; requires a station PIN header |
| POST | `/api/gate/batch-sync` | Reconcile up to 100 signed offline admissions; requires a station PIN header. Returns `synced_ticket_ids` for confirmed updates or exact retries. Other submissions stay pending for review. |

New orders use category quantities without assigned seats or a seat hold. Legacy seat-map routes remain in the route inventory for compatibility; their presence does not make them part of the category checkout flow. The gate registry response includes `ticketId` and `token` as well as the signed `qrPayload`, so offline clients can persist each ticket under a stable unique ID.

Apply Backbone D1 migrations before deploying code that depends on them. Migrations `0011_order_upload_capabilities.sql`, `0012_expiry_release_idempotency.sql`, and `0013_shared_limits_and_order_indexes.sql` add order upload digests, the cross-isolate expiry-release ledger, shared verifier PIN lockout state, and order/ticket query indexes. Both Workers bind the same D1 database; migration files are maintained in the Backbone repository. Release tooling must apply these migrations once to the shared target database before either Worker version that depends on them is deployed.

Some route comments label authentication as planned or phase-specific. Confirm the handler’s actual checks before relying on that behavior; route presence does not imply that Clerk JWT verification or ownership enforcement is complete.

## Ops route inventory

Implementation: [`backend/viramayak-ops/src/routes/admin.ts`](backend/viramayak-ops/src/routes/admin.ts), [`pos.ts`](backend/viramayak-ops/src/routes/pos.ts), and service routing in [`index.ts`](backend/viramayak-ops/src/index.ts).

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/admin/orders/pending` | Receipt-backed online review queue and history; excludes POS and incomplete or expired reservations. Includes `reviewable` per row. |
| GET | `/api/admin/orders/activity` | Receipt submission and staff review events for visible online orders; excludes POS issuance and pre-submission events. |
| POST | `/api/admin/orders/run-ocr` | Run OCR for an order's payment evidence |
| POST | `/api/admin/orders/lock` | Open a current review or read-only history view. Orders that left the queue return `ORDER_NOT_REVIEWABLE` and `refreshQueue: true`. |
| POST | `/api/admin/orders/release` | Release a verifier review lease |
| GET | `/api/admin/orders/slip` | Read payment evidence from object storage |
| POST | `/api/admin/orders/verify` | Approve or reject a reviewed order |
| GET | `/api/admin/auth/session` | Report Cloudflare Access Gate 1 and cockpit Gate 2 status |
| POST | `/api/admin/auth/verify-pin` | Verify cockpit PIN; requires an allowed Cloudflare Access identity and sets an HttpOnly cockpit session cookie |
| POST | `/api/admin/auth/logout` | Expire the cockpit session cookie |
| GET | `/api/pos/auth/session` | Report POS station session status |
| POST | `/api/pos/auth/verify-pin` | Verify POS PIN and set a separate HttpOnly POS session cookie; this cookie does not unlock cockpit administration |
| POST | `/api/pos/auth/logout` | Expire the POS session cookie |
| GET | `/api/pos/activity`, `/api/admin/pos/activity` | POS activity feed |
| POST | `/api/pos/issue`, `/api/admin/pos/issue` | Direct box-office issuance |

The Ops Worker also serves staff interfaces and consumes `viramayak-tasks`; its Wrangler configuration schedules an expiration sweep. It requires a configured ticket HMAC secret and POS/verifier PIN before normal requests proceed. Staff order routes require both an allowed Cloudflare Access identity and a valid cockpit session. POS routes use the separate station session. PIN failure counts are keyed by an HMAC of the client IP and stored in D1 so the 15-minute lockout is shared across Worker isolates.

## Data and security guidance

- D1 is the order and ticket data store; R2 stores uploaded evidence. Inventory coordination is implemented with a Durable Object.
- Ticket signing and QR/pass engines are server-side concerns. A QR payload or client-visible ticket identifier is not, by itself, proof of validity.
- Do not place secrets, verifier PINs, Clerk secret keys, signing keys, or private user data in documentation or client code. Keep deployment secrets in the configured environment/vault.
- OCR output is an aid to staff review; the Ops verification route is the decision point.
- Treat status names and payload fields as a versioned interface. When changing them, inspect all consumers (website, Ops UI, gate app), migrations, and queue messages, then update this reference.

## Keeping this reference accurate

When adding or removing a route, update the owning router, this table, any client call sites, and the architecture guide if ownership or flow changes. For precise payload contracts, add examples only after checking handler validation and response construction; redact real identifiers and use clearly synthetic values.

## Category-only purchasing (October 2026 update)

The storefront now submits `items: [{ categoryId, quantity }]` to `POST /api/order/create` without `seatIds` or `holdToken`. The existing category stock transaction reserves passes, and receipt upload/authentication rules are unchanged. The cart allows at most 10 passes total.

Ops `POST /api/pos/issue` now also accepts `items: [{ categoryId, quantity }]`, up to 20 passes total. Counts must be positive integers. All requested categories must be active and have sufficient stock at transaction commit. Prices and complimentary totals are computed by Ops. An unavailable category returns 400; a stock conflict returns 409 and rolls back the entire issuance. Category-only responses have `order.seats: []` and each ticket has `seatNumber: null`. `order_items` stores category quantities with `seat_id = NULL`. Signed passes and gate verification continue to use each ticket's category. Legacy POS seat payloads are rejected; new issuance uses category quantities.

## Gate registry v2 (Android v1.6)

`GET /api/gate/sync?format=v2` requires the existing dedicated station PIN. The first response creates an immutable private snapshot; subsequent requests use `format=v2&snapshot=<snapshotId>&page=<page>`.

Response fields: `version: 2`, `snapshotId`, `generatedAt` (Unix milliseconds), `total`, zero-based `page`, `pageCount`, `payload` (JSON string containing up to 250 ticket records), and lowercase hexadecimal `sha256` of the UTF-8 payload. The ticket record contains ticket ID/token/QR payload, booking reference, attendee name, category, and admission state; no seat, NIC, receipt, or payment details. Snapshot limits are 10,000 passes and 8 MiB; snapshots expire after 30 minutes. Invalid pages return 400; expired/missing snapshots return 410; unavailable storage/capacity returns 503. Responses are private and not cacheable.

The existing flat-array response remains unchanged when `format=v2` is absent. Android v1.6 can accept that legacy array from servers that do not yet support v2; a valid HTTP Date is required for freshness. Downloads must validate every page and record before atomic local activation and preserve unsynced admissions/conflicts. Searching an order must never admit all passes under its booking reference.
