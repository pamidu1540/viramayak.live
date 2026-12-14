# Google Sheets DR mirror: deployment and operations

The old evaluation described the unauthenticated v2 Apps Script and is superseded by the v3 source in `scripts/dr_google_sheets.js`. Matching copies are maintained in the Backbone and Ops repositories. Paste this script into the Apps Script project bound to the DR spreadsheet.

## One-time setup

1. In Apps Script **Project Settings → Script Properties**, add `DR_HMAC_SECRET`. Use a randomly generated secret of at least 32 characters. Do not put it in the script source or a spreadsheet cell.
2. Replace the Apps Script project source with `backend/viramayak-backbone/scripts/dr_google_sheets.js` and save it.
3. In **Deploy → Manage deployments**, edit the existing **Web app** deployment and select **New version** to keep its `/exec` URL. Set **Execute as** to the spreadsheet owner and **Who has access** to **Anyone** so Cloudflare can reach the endpoint without a Google session. The script verifies the HMAC before processing requests.
4. Store that same secret as the `GOOGLE_FORM_HMAC_SECRET` Wrangler secret on both `viramayak-backbone` and `viramayak-ops`. Set `GOOGLE_FORM_URL` to the deployed `/exec` URL on each Worker if it differs from the configured default.
5. Keep `GOOGLE_FORM_URL` as the `/exec` endpoint without `action`, `dr_ts`, `dr_nonce`, or `dr_sig` query parameters. The caller creates fresh signatures for each request.

The recovery command also requires `GOOGLE_FORM_HMAC_SECRET` (or `DR_HMAC_SECRET`) in its process environment. `GOOGLE_FORM_URL` may override its endpoint. It now follows Apps Script redirects and fails closed if authentication or the JSON response fails.

## Request behavior

- Cloudflare signs the exact JSON body with HMAC-SHA256 and adds a timestamp and one-time nonce. GET requests sign the requested action, timestamp, and nonce.
- Apps Script rejects missing/invalid signatures, stale timestamps, reused nonces, unknown event types, malformed/oversized payloads, invalid amounts, and spreadsheet-formula-like text.
- Attendee/order list and statistics actions require the same signature. Keep the script deployed as a web app; callers inspect the JSON `success` field because Apps Script `ContentService` does not provide custom HTTP error statuses.
- Event IDs are cached for ten minutes to acknowledge retries without adding duplicate sheet rows. This is a short retry deduplication window, not a durable idempotency ledger.
- Worker console and D1 sync logs retain only event identifiers and delivery status; attendee details remain in the intended DR sheet and order records.

## Remaining constraints

- Google Sheets is a secondary DR/reporting mirror, not the ticketing source of truth. D1 remains authoritative.
- The sheet upsert and summary reads still scan sheet rows. This is acceptable only while the mirror remains modest; large order volumes need batched ingestion or a database-backed archive.
- Google Sheets does not provide a transaction across the audit, orders, and POS tabs. A partial multi-tab write can still require reconciliation.
- Do not treat the Apps Script URL or public web-app setting as a secret. Rotate the HMAC secret in both Apps Script Properties and both Worker deployments together if it is exposed.
