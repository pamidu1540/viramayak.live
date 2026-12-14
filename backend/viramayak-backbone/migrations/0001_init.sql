-- SPDX-License-Identifier: MPL-2.0
-- Viramayak Unified Ticketing Schema Migration
-- Table: ticket_categories
CREATE TABLE IF NOT EXISTS ticket_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  price REAL NOT NULL,
  total_seats INTEGER NOT NULL,
  available_seats INTEGER NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Table: orders
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  clerk_user_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  reference_code TEXT UNIQUE NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  amount_due REAL NOT NULL,
  status TEXT NOT NULL,
  attendee_name TEXT NOT NULL,
  attendee_phone TEXT NOT NULL,
  attendee_nic TEXT,
  student_reg_no TEXT,
  student_id_r2_key TEXT,
  student_id_ocr_text TEXT,
  slip_r2_key TEXT,
  slip_sha256 TEXT,
  slip_ocr_text TEXT,
  bank_tx_ref TEXT,
  rejection_reason TEXT,
  rejection_grace_until TIMESTAMP,
  reviewed_by TEXT,
  verification_started_at TIMESTAMP,
  verified_at TIMESTAMP,
  locked_by_verifier_id TEXT,
  locked_by_verifier_name TEXT,
  locked_at TIMESTAMP,
  lock_expires_at TIMESTAMP,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (category_id) REFERENCES ticket_categories (id)
);

-- Table: issued_tickets
CREATE TABLE IF NOT EXISTS issued_tickets (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  clerk_user_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  attendee_name TEXT,
  ticket_token TEXT UNIQUE NOT NULL,
  hmac_signature TEXT NOT NULL,
  secondary_security_key TEXT NOT NULL,
  is_used INTEGER NOT NULL DEFAULT 0,
  used_at TIMESTAMP,
  checked_in_by TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (order_id) REFERENCES orders (id)
);

-- Table: audit_logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_clerk_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_order_id TEXT,
  details TEXT,
  ip_address TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Table: dr_sync_logs
CREATE TABLE IF NOT EXISTS dr_sync_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL,
  order_id TEXT,
  payload TEXT NOT NULL,
  status TEXT NOT NULL,
  response_code INTEGER,
  error_message TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Seed Categories (The 4 Official Tiers)
INSERT OR REPLACE INTO ticket_categories (id, name, description, price, total_seats, available_seats, is_active)
VALUES
  ('cat_stu', 'Student Pass', 'Discounted admission for students with verified student ID card', 500, 500, 500, 1),
  ('cat_std', 'Standard Pass', 'Standard admission pass to VIRAMAYAK 2026 Musical Experience', 1000, 500, 500, 1),
  ('cat_gen', 'General Pass', 'Premium stage view admission pass with fast-track entry', 2000, 500, 500, 1),
  ('cat_vip', 'VIP Pass', 'Front-row VIP lounge access, priority entrance, and complimentary drink', 5000, 100, 100, 1);
