-- SPDX-License-Identifier: MPL-2.0
-- Persist the verifier alert message so approval can update it in place.
ALTER TABLE orders ADD COLUMN telegram_message_id INTEGER;
ALTER TABLE orders ADD COLUMN telegram_chat_id TEXT;
ALTER TABLE orders ADD COLUMN telegram_message_updated_at TEXT;
