-- SPDX-License-Identifier: MPL-2.0
-- A unique claim token protects expiry processing across concurrent Worker isolates.
ALTER TABLE orders ADD COLUMN expiry_claim_token TEXT;

-- Inventory credits are applied once per expired order/category in the same D1 batch
-- as the status claim. This ledger makes retries safe after Worker restarts.
CREATE TABLE IF NOT EXISTS expired_inventory_releases (
  order_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  released INTEGER NOT NULL DEFAULT 0 CHECK (released IN (0, 1)),
  PRIMARY KEY (order_id, category_id)
);
