-- SPDX-License-Identifier: MPL-2.0
-- REVIEWED PLAN ONLY. Requires migration0018. No UPDATE/DELETE of order history.
-- Execute the single INSERT via --command after separately approving the repair;
-- do not use file import. Each trigger is part of this one atomic SQL statement.
INSERT INTO order_revocations (order_id, expected_status, expected_version, reason, operator, claim_token, mode)
SELECT o.id, o.status, o.version, 'Pre-fix approved revocation omitted inventory credit',
  'inventory_repair', 'legacy_repair_' || o.id, 'LEGACY_REPAIR'
FROM orders o WHERE o.status = 'REVOKED' AND o.verified_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM order_revocations r WHERE r.order_id = o.id)
  AND NOT EXISTS (SELECT 1 FROM expired_inventory_releases e WHERE e.order_id = o.id)
  AND NOT EXISTS (SELECT 1 FROM seats s WHERE s.order_id = o.id)
  AND NOT EXISTS (SELECT 1 FROM issued_tickets t WHERE t.order_id = o.id);
