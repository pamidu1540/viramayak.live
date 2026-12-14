-- SPDX-License-Identifier: MPL-2.0
-- Shared verifier PIN lockout state across Worker isolates.
CREATE TABLE IF NOT EXISTS verifier_pin_attempts (
  ip_key TEXT PRIMARY KEY,
  attempt_count INTEGER NOT NULL CHECK (attempt_count >= 0),
  window_started_at TEXT NOT NULL,
  locked_until TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_verifier_pin_attempts_updated_at
  ON verifier_pin_attempts(updated_at);

-- Match reservation throttles and gate/admin chronology without applying functions
-- to indexed timestamp columns in request predicates.
CREATE INDEX IF NOT EXISTS idx_orders_attendee_nic_created
  ON orders(attendee_nic, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_attendee_phone_created
  ON orders(attendee_phone, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_issued_tickets_created_at
  ON issued_tickets(created_at DESC);
