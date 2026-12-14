# Pending checkout recovery

`GET /api/order/user-orders?includePending=1` (also `/api/orders/user-orders`) accepts the existing `Authorization: Bearer <Clerk session>` header. The response remains `{ success: true, orders: [...] }`, with up to 20 recent orders. The default request without `includePending=1` continues to exclude `PENDING_UPLOAD`.

The opt-in listing includes an unfinished order only when all of these conditions hold:

- Its status is `PENDING_UPLOAD`.
- `expires_at` is later than the database's current time.
- `clerk_user_id` exactly equals the verified session user id. The legacy guest-email fallback does not expose unfinished orders.

Existing fields include `id`, `reference_code`, `status`, `quantity`, `amount_due`, `items_json`, parsed `seats`, attendee details, `created_at` and `expires_at`. No upload capability, session token, or private receipt object key is returned. Other accounts and expired drafts are excluded. Dates are UTC database timestamps.

To resume, display the unfinished checkout separately from completed bookings, collect a receipt image, and call the existing `POST /api/order/upload-slip` with the same owner session header and multipart `orderId` / `slip`. An owner session authorizes this request without `uploadToken`. Do not create another order or acquire a new seat hold. The existing guarded upload transition can return 409 if the order expired or changed; refresh the order status/list before another attempt.

`GET /api/order/status?id=<id>` or `?ref=<reference>` remains available to an authenticated owner. It provides the same pending-order details for a known booking. New booking requests use category quantities and do not assign physical seats. Receipt object keys use a unique per-upload identifier, so concurrent attempts cannot overwrite each other's image evidence.
