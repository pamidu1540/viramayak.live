-- SPDX-License-Identifier: MPL-2.0
-- One request INSERT runs the full business transition in its SQLite statement.
-- This does not depend on REST multi-statement transaction semantics or D1 import.
CREATE TABLE order_revocations (
  order_id TEXT PRIMARY KEY REFERENCES orders(id),
  expected_status TEXT NOT NULL,
  expected_version INTEGER NOT NULL,
  reason TEXT NOT NULL,
  operator TEXT NOT NULL CHECK(length(trim(operator)) > 0),
  claim_token TEXT NOT NULL UNIQUE,
  mode TEXT NOT NULL DEFAULT 'REVOKE' CHECK(mode IN ('REVOKE','LEGACY_REPAIR')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TRIGGER apply_order_revocation AFTER INSERT ON order_revocations
BEGIN
  SELECT RAISE(ABORT, 'Revocation order changed') WHERE NOT EXISTS (
    SELECT 1 FROM orders o WHERE o.id = NEW.order_id
      AND o.status = NEW.expected_status AND o.version = NEW.expected_version
      AND ((NEW.mode = 'REVOKE' AND o.status <> 'REVOKED') OR
        (NEW.mode = 'LEGACY_REPAIR' AND o.status = 'REVOKED' AND o.verified_at IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM expired_inventory_releases e WHERE e.order_id = o.id)
          AND NOT EXISTS (SELECT 1 FROM seats s WHERE s.order_id = o.id)
          AND NOT EXISTS (SELECT 1 FROM issued_tickets t WHERE t.order_id = o.id)))
  );
  SELECT RAISE(ABORT, 'Invalid revocation inventory') WHERE
    (NEW.mode = 'LEGACY_REPAIR' OR NEW.expected_status IN ('APPROVED','UNDER_REVIEW','PENDING_UPLOAD','REJECTED_GRACE'))
    AND (NOT EXISTS (SELECT 1 FROM order_items WHERE order_id = NEW.order_id)
      OR (SELECT SUM(quantity) FROM order_items WHERE order_id = NEW.order_id)
        <> (SELECT quantity FROM orders WHERE id = NEW.order_id)
      OR EXISTS (SELECT 1 FROM order_items i LEFT JOIN ticket_categories c ON c.id = i.category_id
        WHERE i.order_id = NEW.order_id AND (i.quantity <= 0 OR typeof(i.quantity) <> 'integer' OR c.id IS NULL))
      OR EXISTS (SELECT 1 FROM expired_inventory_releases e WHERE e.order_id = NEW.order_id
        AND e.quantity <> COALESCE((SELECT SUM(i.quantity) FROM order_items i WHERE i.order_id = e.order_id AND i.category_id = e.category_id), -1)));

  INSERT OR IGNORE INTO expired_inventory_releases (order_id, category_id, quantity, released)
    SELECT order_id, category_id, SUM(quantity), 0 FROM order_items WHERE order_id = NEW.order_id
      AND (NEW.mode = 'LEGACY_REPAIR' OR NEW.expected_status IN ('APPROVED','UNDER_REVIEW','PENDING_UPLOAD','REJECTED_GRACE'))
    GROUP BY order_id, category_id;
  SELECT RAISE(ABORT, 'Revocation inventory exceeds capacity') WHERE EXISTS (
    SELECT 1 FROM ticket_categories c JOIN expired_inventory_releases e ON e.category_id = c.id
    WHERE e.order_id = NEW.order_id AND e.released = 0
      AND (c.available_seats < 0 OR c.available_seats + e.quantity > c.total_seats)
  );
  UPDATE ticket_categories SET available_seats = available_seats + (
    SELECT quantity FROM expired_inventory_releases e
    WHERE e.order_id = NEW.order_id AND e.category_id = ticket_categories.id AND e.released = 0)
    WHERE (NEW.mode = 'LEGACY_REPAIR' OR NEW.expected_status IN ('APPROVED','UNDER_REVIEW','PENDING_UPLOAD','REJECTED_GRACE'))
      AND EXISTS (SELECT 1 FROM expired_inventory_releases e
        WHERE e.order_id = NEW.order_id AND e.category_id = ticket_categories.id AND e.released = 0);
  UPDATE expired_inventory_releases SET released = 1 WHERE order_id = NEW.order_id AND released = 0
    AND (NEW.mode = 'LEGACY_REPAIR' OR NEW.expected_status IN ('APPROVED','UNDER_REVIEW','PENDING_UPLOAD','REJECTED_GRACE'));

  UPDATE orders SET version = version + 1, status = 'REVOKED',
    rejection_reason = 'REVOKED: ' || NEW.reason, expiry_claim_token = NEW.claim_token,
    locked_by_verifier_id = NULL, locked_by_verifier_name = NULL, locked_at = NULL,
    lock_expires_at = NULL, rejection_grace_until = NULL, updated_at = datetime('now')
    WHERE id = NEW.order_id AND NEW.mode = 'REVOKE';
  UPDATE seats SET status = 'AVAILABLE', order_id = NULL, held_by_token = NULL, held_until = NULL
    WHERE order_id = NEW.order_id AND NEW.mode = 'REVOKE';
  DELETE FROM issued_tickets WHERE order_id = NEW.order_id AND NEW.mode = 'REVOKE';
  INSERT INTO audit_logs (actor_clerk_id, action, target_order_id, details)
    VALUES (NEW.operator, CASE WHEN NEW.mode = 'REVOKE' THEN 'ORDER_REVOKED' ELSE 'LEGACY_REVOKED_INVENTORY_REPAIRED' END,
      NEW.order_id, json_object('reason', NEW.reason, 'claim', NEW.claim_token));
  INSERT INTO dr_sync_logs (event_type, order_id, payload, status)
    VALUES (CASE WHEN NEW.mode = 'REVOKE' THEN 'ORDER_REVOKED' ELSE 'LEGACY_REVOKED_INVENTORY_REPAIRED' END,
      NEW.order_id, json_object('reason', NEW.reason, 'operator', NEW.operator, 'timestamp', datetime('now')), 'COMPLETED');
END;
