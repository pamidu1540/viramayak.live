-- SPDX-License-Identifier: MPL-2.0
-- Store only a digest of the one-time upload capability returned to a purchaser.
ALTER TABLE orders ADD COLUMN upload_token_hash TEXT;
CREATE INDEX IF NOT EXISTS idx_orders_upload_token_hash ON orders(upload_token_hash);
