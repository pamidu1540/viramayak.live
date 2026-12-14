-- SPDX-License-Identifier: MPL-2.0
-- Migration 0003: Reverification Support
-- Track previous slip assets and verification attempts for orders undergoing re-verification or grace period correction

ALTER TABLE orders ADD COLUMN previous_slip_r2_key TEXT;
ALTER TABLE orders ADD COLUMN previous_slip_ocr_text TEXT;
ALTER TABLE orders ADD COLUMN verification_attempt INTEGER DEFAULT 1;
