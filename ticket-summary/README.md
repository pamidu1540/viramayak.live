# Ticket summary portal

An authenticated sales dashboard for approved ticket orders. The Worker reads the order and issued-ticket ledger through D1 and retrieves remaining inventory from Backbone's private SummaryInventory service.

## Source structure

- public/: dashboard HTML, JavaScript, styles and response headers.
- worker/access.mjs: PIN sessions and protected report routes.
- worker/summary.mjs: aggregate SQL, validation and private staff labels.
- worker/pin-limits.mjs: persistent PIN attempt limits.
- preview.cjs: local adapter using synthetic fixtures.

## Accounting

Revenue is counted once per approved order. Paid tickets and complimentary admissions are reported separately. Revoked, rejected, expired and unfinished orders are excluded. Historical dates describe currently valid sales grouped by approval date; they do not reconstruct past database states. Remaining inventory includes active checkout holds. Failed refreshes retain the previous successful report.

## Configuration and privacy

Configure your own D1 database identifier and inventory service before deployment. The checked-in deployment configuration contains a placeholder database identifier and disables the workers.dev route.

Supply PORTAL_PIN, PORTAL_SESSION_KEY and optional PORTAL_STAFF_MAP through a secret store. PORTAL_STAFF_MAP is a JSON object mapping staff identities to display labels. Unmapped identities display as Not recorded; personal email addresses are never bundled or returned as fallback labels. Do not commit operational identity mappings or secret files.

Sessions are signed, Secure, HttpOnly and SameSite=Strict in production. Responses containing reports are private and no-store. Login attempts use persistent source and global limits. Missing configuration fails closed. The database must include the PIN-attempt table expected by worker/pin-limits.mjs.

## Development

Use the Node and package manager versions in package.json and .node-version. Install dependencies with pnpm install --frozen-lockfile. Run node preview.cjs with PORTAL_PIN and PORTAL_SESSION_KEY in its environment for a local synthetic preview. The workspace-specific start-preview.ps1 helper additionally requires an external encrypted vault installation; standalone contributors can invoke the adapter directly.

Run npm test for accounting, session, loading and rendering regressions. Use the lint and format:check scripts for source checks. Deploy manually only after configuring your own bindings and secrets.
