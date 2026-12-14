-- SPDX-License-Identifier: MPL-2.0
-- Migration: Add attendee_email column to orders table
ALTER TABLE orders ADD COLUMN attendee_email TEXT;
