-- SPDX-License-Identifier: MPL-2.0
-- Fresh databases require the seat metadata that older production installations
-- added outside the migration history. Before applying to an existing database,
-- run scripts/prepare-seat-schema.cjs: it inspects and reconciles those columns
-- without repeating ALTER TABLE or changing existing rows.
ALTER TABLE orders ADD COLUMN seat_numbers_json TEXT;
ALTER TABLE issued_tickets ADD COLUMN seat_number TEXT;
