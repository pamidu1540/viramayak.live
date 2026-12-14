# STUDENT PASS 200 category

Local implementation adds `cat_pos_200`, priced at LKR 200, with an initial allocation of 54 passes. The label is `STUDENT PASS 200`; no seating location or eligibility is implied.

## Sales and inventory

- POS reads authenticated, uncached `/api/pos/categories` availability through the existing signed Durable Object service binding.
- Issuance uses the existing signed DO hold followed by the guarded D1 order, order-item, issued-ticket and outbox batch. There is no separate sale path.
- Existing 20-pass cart limits, payment methods, idempotency, sold-out checks and revocation stock restoration apply.
- Public category responses exclude this allocation, including the D1 fallback. Online checkout and draft/hold validation reject it, even for a manually constructed request.
- Both summary collectors include its capacity, remaining inventory, issued counts and channel revenue. Revoked orders are excluded using the existing ledger rules. Complimentary passes remain zero revenue.

## Production rollout

Deployed on 5 November 2026. Migration `0024_pos_200_category.sql` was applied after the Worker protections and summary support were deployed. The initial production check confirmed 54 available, zero issued, a valid summary report, and exclusion from public category responses. The steps below document the required ordering for an equivalent rollout.

1. Deploy Backbone first so its public category responses and online purchase validation exclude `cat_pos_200`.
2. Deploy Ops and the standalone ticket summary so both accept the new category. The collectors also accept the original four-category database during rollout.
3. Apply Backbone migration `0024_pos_200_category.sql` to the shared D1 database. It inserts the new row without modifying existing allocations. Reapplying it does not reset sold inventory.
4. Verify staff availability shows 54 initially and public category responses omit it. Validate the summary category stock and subsequent sales through the normal operational process.

Do not apply the category migration before the public checkout protections and summary support are deployed.

## Local validation

- Backbone boundary and booking recovery tests cover online rejection, both public listing paths and repeat migration safety.
- Ops category issuance tests cover mixed sales, LKR 200 server pricing, all 54 passes, sold-out rejection and authenticated availability.
- Standalone summary tests cover four/five-category rollout, stock, paid count, income, revocation and SQL parity with Ops.
