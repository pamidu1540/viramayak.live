-- SPDX-License-Identifier: MPL-2.0
-- Migration 0009: Add performance indexes on orders, issued_tickets, and audit_logs (CRIT-03, Section H & N remediation)

-- Orders query optimizations
CREATE INDEX IF NOT EXISTS idx_orders_status_updated ON orders(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_clerk_user_id ON orders(clerk_user_id);
CREATE INDEX IF NOT EXISTS idx_orders_attendee_email ON orders(attendee_email);
CREATE INDEX IF NOT EXISTS idx_orders_attendee_nic ON orders(attendee_nic);
CREATE INDEX IF NOT EXISTS idx_orders_locked ON orders(locked_by_verifier_id, lock_expires_at);
CREATE INDEX IF NOT EXISTS idx_orders_expires_status ON orders(expires_at, status);

-- Issued tickets optimizations for my-tickets, download & gate verification
CREATE INDEX IF NOT EXISTS idx_issued_tickets_order_id ON issued_tickets(order_id);
CREATE INDEX IF NOT EXISTS idx_issued_tickets_clerk_user_id ON issued_tickets(clerk_user_id);
CREATE INDEX IF NOT EXISTS idx_issued_tickets_category_used ON issued_tickets(category_id, is_used);

-- Audit logs optimization for verifier history inspection
CREATE INDEX IF NOT EXISTS idx_audit_logs_target_order ON audit_logs(target_order_id);
