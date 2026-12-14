-- SPDX-License-Identifier: MPL-2.0
-- Migration 0010: Add normalized order_items table with foreign keys (Audit Report Section H.2 remediation)

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  seat_id TEXT,
  unit_price REAL NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE,
  FOREIGN KEY (category_id) REFERENCES ticket_categories (id),
  FOREIGN KEY (seat_id) REFERENCES seats (id)
);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_seat_id ON order_items(seat_id);
CREATE INDEX IF NOT EXISTS idx_order_items_category_id ON order_items(category_id);
