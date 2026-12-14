# VIRAMAYAK attendance portal

An attendance dashboard for the Android gate workflow. Deployment configuration contains example bindings. The [retirement record](../../docs/SERVICE_RETIREMENT.md) preserves its operational history.

This separate Worker reads the configured D1 database. Attendance reads approved orders and their individual issued tickets; names and booking references are never used as ticket identity. No ticket tokens, signatures, email addresses, telephone numbers, or receipts are returned. The read is bounded to 10,000 records and fails rather than silently truncating. Online and reconciled offline GatePass admissions appear on the next refresh. Pending admissions still on a device are not visible until synced.

The six-digit PIN screen grants access to a single gate or the supervisor dashboard. Gate operators see only admissions recorded for their gate. The supervisor can view all gates, an individual gate, or older scans without an assigned gate. Event-wide approved and remaining counts appear in the all-gates view. Sessions use signed Secure, HttpOnly, SameSite=Strict cookies for 12 hours. Login has D1-backed source and global attempt limits. The selected PIN is bound to the session signature so rotating it invalidates existing sessions for that role.

Polling runs every 10 seconds while unlocked and visible, with one request in flight and a 10-second request deadline. Failed refreshes retain the previous data. Activity pagination uses ten passes per page and searches the loaded snapshot. All displayed live times use Asia/Colombo. Public assets contain no sample ticket data; root files are the source copied into public for deployment. preview-server.cjs is the earlier static prototype server and does not implement production APIs.

### Gate PIN rollout

1. Upload all pending scans from each device while the old gate login is still active. Legacy scans stay visible to the supervisor under **Unassigned / older scans**.
2. Install GatePass v1.9 on the scanners. Confirm the devices can unlock and download their ticket registry.
3. Store three or four distinct six-digit PINs in the encrypted vault as `GATE_PIN_1` through `GATE_PIN_4`. Use the same secret value for each corresponding key on both Workers. Store a separate `ATTENDANCE_SUPERVISOR_PIN` for the portal only. Keep the portal's existing `PORTAL_SESSION_KEY` secret. The supervisor PIN must differ from every gate PIN and any legacy scanner or registry PIN.
4. Stage the new secrets and Worker code together or use a coordinated cutover. Deploy Backbone with the configured gate secrets, then deploy the attendance portal. Once Backbone has gate-specific secrets, it stops accepting the legacy scanner PIN. The portal's old POS PIN stops granting attendance access with this release.
5. Confirm each gate PIN opens the matching station in the app and portal. Confirm the supervisor sees all gates in the portal. Check a same-gate offline upload on a test ticket before operating live.

Deployment requires a local Wrangler installation with this directory's wrangler.jsonc. Copy the root HTML, CSS, and JS into public before packaging. Only public assets and worker modules are deployed. Review the checked-in configuration and provision your own resources before any deployment.

Run `node --test worker/access.test.mjs` to verify that gate sessions enforce their scope, supervisors can switch gates, and PIN rotation invalidates existing sessions.
