-- SPDX-License-Identifier: MPL-2.0
-- Trace displayed checkout references before receipt submission. These rows do
-- not reserve inventory, create orders, or represent received bank payments.
CREATE TABLE IF NOT EXISTS checkout_drafts (
  reference_code TEXT NOT NULL,
  clerk_user_id TEXT NOT NULL,
  attendee_name TEXT NOT NULL DEFAULT '',
  attendee_phone TEXT NOT NULL DEFAULT '',
  attendee_email TEXT,
  items_json TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10),
  amount_due REAL NOT NULL CHECK (amount_due >= 0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  retain_until TEXT NOT NULL DEFAULT (datetime('now', '+30 days')),
  PRIMARY KEY (reference_code, clerk_user_id)
);
CREATE INDEX IF NOT EXISTS idx_checkout_drafts_owner_created
  ON checkout_drafts(clerk_user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_checkout_drafts_retention
  ON checkout_drafts(retain_until);
