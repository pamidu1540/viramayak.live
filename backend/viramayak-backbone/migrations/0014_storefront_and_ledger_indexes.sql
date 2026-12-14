-- SPDX-License-Identifier: MPL-2.0
-- Workload indexes for order history, automated expiry cleanup, seat holds,
-- and queue idempotency checks against the shared operational event ledger.

CREATE INDEX IF NOT EXISTS idx_orders_clerk_created
  ON orders(clerk_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_email_created
  ON orders(attendee_email, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_pending_expiry_expr
  ON orders(datetime(expires_at))
  WHERE status = 'PENDING_UPLOAD';
CREATE INDEX IF NOT EXISTS idx_orders_rejected_grace_expiry_expr
  ON orders(datetime(rejection_grace_until))
  WHERE status = 'REJECTED_GRACE';

CREATE INDEX IF NOT EXISTS idx_seats_orphan_hold_expiry_expr
  ON seats(datetime(held_until))
  WHERE status = 'HELD' AND order_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_dr_sync_logs_order_event
  ON dr_sync_logs(order_id, event_type);
