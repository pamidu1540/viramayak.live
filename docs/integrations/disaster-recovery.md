# Google Sheets transaction recovery log

The recovery integration writes selected business events to Google Sheets through a signed Apps Script endpoint. It provides a secondary operational record of order transitions, issued passes and staff decisions. It is not a complete backup of D1, R2 or Durable Object state.

## Implementation

[cloudflare.ts](../../backend/viramayak-ops/src/lib/cloudflare.ts) constructs signed requests with a timestamp and nonce. The [Apps Script receiver](../../scripts/dr_google_sheets.js) validates requests and writes structured records. The source also retains the [Ops receiver copy](../../backend/viramayak-ops/scripts/dr_google_sheets.js). Keep the receiver deployment and client protocol aligned when editing either implementation.

`SYNC_DR` runs through the transactional outbox and records synchronization outcomes in D1. Pass details are category quantities; optional historical seat metadata cannot prevent the current order snapshot from syncing. Event and order identifiers support tracing, while recovery entries preserve business details needed by authorized operators.

## Configuration and setup

Create an access-controlled spreadsheet and Apps Script deployment under the responsible organization. Configure `GOOGLE_FORM_URL` and `GOOGLE_FORM_HMAC_SECRET` for the signed endpoint. `GOOGLE_FORM_FIELD_MAP` and `GOOGLE_FORM_PAYLOAD_ENTRY` remain compatibility configuration for supported form-style paths; inspect the sender and receiver before selecting a mode. Store the shared secret outside Git and deploy the matching receiver script before enabling traffic.

Review spreadsheet permissions, retention and operator access. The recovery record can contain attendee details and ticket identifiers; sanitized application telemetry is not a substitute for protecting this destination.

## Verification and recovery

Use synthetic identifiers to check valid signatures, invalid signatures, event identifiers, timestamp handling and retry behavior. Inspect both the D1 synchronization receipt and the intended spreadsheet row. A transport response alone does not prove that the intended row was written.

Recovering a service requires separate plans for D1 records, R2 receipts and inventory coordination. Preserve backups outside the repository, verify integrity and use an isolated restore target where possible. Historical summary reconstruction must account for later revocations; a query over current approved orders alone can undercount a past reporting point.
