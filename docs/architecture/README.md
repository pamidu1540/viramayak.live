# System architecture

VIRAMAYAK combines a public event site, category-based ticket checkout, staff order review, box-office sales, digital passes, gate admission and sales reporting. Separate deployment units isolate public traffic, staff workflows and background delivery while sharing explicit data and inventory boundaries.

```mermaid
flowchart TD
  Visitor[Customer browser] --> Site[Astro event site and storefront]
  Site --> Clerk[Clerk customer sessions]
  Site --> API[Backbone Worker]
  API --> Bot[Turnstile verification]
  API --> Inventory[Inventory Durable Object]
  API --> DB[(D1 ledger and outbox)]
  API --> R2[(R2 receipt storage)]
  Staff[Authorized staff] --> Ops[Ops Worker: cockpit and POS]
  Ops --> DB
  Ops --> Inventory
  DB --> Replay[Outbox replay]
  Replay --> Queue[Cloudflare Queue]
  Queue --> Consumer[Ops task consumer]
  Consumer --> DB
  Consumer --> R2
  Consumer --> Email[Resend and PDF delivery]
  Consumer --> OCR[Gemini receipt assistance]
  Consumer --> Chat[Telegram verifier alerts]
  Consumer --> DR[Signed Sheets recovery log]
  Gate[Android gate stations] --> API
  Reports[Sales and attendance portals] --> Ops
  API --> Errors[Honeybadger]
  Ops --> Errors
  Telemetry[Observability Worker] --> Metrics[Datadog]
  Email --> Webhook[Signed Resend events]
  Webhook --> Telemetry
```

## Business workflows

### Online orders

Customers select ticket categories and quantities, authenticate, create an order and upload payment evidence. The frontend retains recoverable checkout state across refreshes and uses a bounded payment window. The backend owns availability, reservation expiry and the authoritative order state. Receipt upload, automated reading and staff approval are distinct transitions.

The verifier cockpit coordinates review locks and decisions. Approved orders create issued-ticket records; email/PDF delivery and recovery logging follow through the outbox. Replaced receipts invalidate stale background work, and delayed client responses cannot overwrite newer visible state. See [API reference](../../API_CONTRACT.md) for routes and [authentication](../integrations/authentication.md) for ownership boundaries.

### Box-office sales and revocation

POS selects category and count rather than exact seats. Staff identity, payment method, issued passes and activity logs support accounting. Revocation must update order/ticket validity and inventory consistently; legacy revoked-order repair tooling is retained separately from ordinary issuance. See [POS routes](../../backend/viramayak-ops/src/routes/pos.ts), [admin routes](../../backend/viramayak-ops/src/routes/admin.ts) and [atomic-revocation tests](../../backend/viramayak-backbone/scripts/test-atomic-revocations.cjs).

### Gate admission

The Android client scans passes against online authorization and a local registry fallback. It records pending offline admissions and synchronizes on reconnection. Stations have separate operating credentials. Offline stations cannot have instantaneous knowledge of other disconnected stations or a newly revoked order; registry freshness and reconciliation are operational requirements. See [GatePass](../../mobile/viramayak-gatepass/README.md), [repository](../../mobile/viramayak-gatepass/source/app/src/main/java/com/example/domain/GateRepository.kt) and [gate routes](../../backend/viramayak-backbone/src/routes/gate.ts).

### Reporting

The sales collector reconciles approved orders, issued tickets, category quantities, staff/channel totals and coordinated inventory. Revoked orders require explicit accounting treatment. Current ledger reports and historical point-in-time reports have different data requirements; a later revocation changes what a naive current-state query sees. The standalone reporting portal is mirrored into Ops with a parity-check script. Attendance has its own portal and gate-data boundary.

## Reliability and privacy boundaries

Business state is committed separately from external delivery. Durable task state, leases, per-action receipts, retries and current-state checks address timeouts, duplicated messages and delayed processing. These mechanisms reduce failure modes without promising exactly-once execution across independent providers.

Customer receipt images go to R2 and the configured OCR provider. Transaction records can go to the configured recovery sheet and authorized staff notifications. Error reports and infrastructure telemetry are sanitized independently. Credentials, signing keys, customer exports and private evidence remain outside source control.

Exact-seat selection was replaced by category admission. Historical SQL and optional compatibility fields are retained to explain migrations and support old records; their presence does not require visitors to choose seats. Provider retirement and deployment state are recorded in [service retirement](../SERVICE_RETIREMENT.md); source preservation is independent of service activation.

See the [integration catalogue](../integrations/README.md), [project overview](../PROJECT_OVERVIEW.md), [source map](../../MONOREPO.md) and [public release review](../PUBLIC_RELEASE.md).
