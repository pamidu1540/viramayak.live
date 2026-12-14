# Unfinished checkout tracing

`POST /api/order/checkout-draft` records a checkout reference and its verified Clerk owner before the customer submits a receipt. This trace helps reconcile a bank transfer whose payer stopped at the payment instructions. It does not create an order, reserve inventory permanently, prove a payment, or change confirmation, the review queue, or sales summaries. It can request an expiring category hold in EventInventoryDO.

The storefront sends a first snapshot when signed-in checkout opens, then debounces name, phone and email edits. It also attempts a flush when bank details/reference are copied or the page is hidden. Requests are serialized, duplicate successful snapshots are suppressed, and failures retry with bounded backoff while the page remains open. After a saved snapshot, Backbone asks the shared EventInventoryDO for a 15-minute category/count hold. The final order path refreshes that hold before committing the order. Capture and hold are nonblocking during checkout; order creation fails closed if it cannot obtain a hold.

## Stored data and access

Migration `0023_checkout_drafts.sql` adds a separate D1 table. Stored fields are the displayed reference, verified Clerk user ID, entered name/phone/email, category quantities, D1-calculated total, and timestamps. Token email takes precedence when available. Contact fields are customer-entered leads, not verified payment identity. NICs, student IDs, receipts, authentication tokens, and browser session data are excluded. Personal details are not copied into application/Honeybadger logs. There is no public draft lookup endpoint.

Writes are scoped to the verified owner, including when two customers supply the same reference. The endpoint bounds request size, validates active categories and quantity, derives prices from D1, limits each owner to 25 new references per hour, skips unchanged updates, and defers rapid changes for retry. Draft rows never alter the permanent order or inventory ledger. Temporary holds live in EventInventoryDO's SQLite storage and are authenticated with a timestamped, nonce-protected HMAC using the existing ticket signing secret. D1 remains authoritative for available inventory and the final atomic order commit; the DO coordinates competing category holds across Backbone and POS. At order creation, each hold is linked to the D1 order ID. A throttled reconciliation removes leftover holds for orders committed to D1, so an interrupted release cannot make a completed order count twice. Expired holds are removed by the DO alarm. Sellout and temporary-hold conflicts return separate codes and customer-facing messages.

Records become eligible for deletion 30 days after creation. Each capture removes at most 20 expired rows using the retention index; removal is opportunistic and can be delayed when there is no capture traffic.

## Staff investigation

Use an authorized, parameterized D1 lookup by reference. Compare the account and entered contact details against the bank sender/receipt; do not infer payment from activity or from an abandoned draft.

```sql
SELECT d.reference_code, d.clerk_user_id, d.attendee_name,
       d.attendee_phone, d.attendee_email, d.items_json, d.quantity,
       d.amount_due, d.created_at, d.updated_at,
       o.id AS order_id, o.status AS order_status,
       CASE WHEN o.id IS NOT NULL THEN 'ORDER_CREATED'
            WHEN d.created_at <= datetime('now', '-15 minutes') THEN 'UNFINISHED'
            ELSE 'CHECKOUT_OPENED' END AS trace_status
FROM checkout_drafts d
LEFT JOIN orders o ON o.reference_code = d.reference_code
                 AND o.clerk_user_id = d.clerk_user_id
WHERE d.reference_code = ?
ORDER BY d.created_at DESC;
```

A reference collision may cause normal order creation to issue a replacement code. If no same-reference order is found, use the verified Clerk owner to investigate their actual orders. `UNFINISHED` means no matching order after 15 minutes, not that the customer paid or closed the page.

## Rollout

Migration 0023 creates the recovery trace table. The category-hold and nonce tables are initialized by EventInventoryDO without a D1 migration. Deploy Backbone and Ops with the same existing `TICKET_HMAC_SECRET`; deploy the storefront capture client after the worker changes. The draft logger remains best-effort; final order creation requires the DO hold and then atomically writes the permanent inventory and order state to D1. This trace cannot reconstruct historical browser-only references that were never persisted.
