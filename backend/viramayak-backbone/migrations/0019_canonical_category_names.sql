-- SPDX-License-Identifier: MPL-2.0
-- Migration 0019: Synchronize ticket category names with official storefront branding
UPDATE ticket_categories SET name = 'Main Floor' WHERE id = 'cat_std';
UPDATE ticket_categories SET name = 'Comfort Zone' WHERE id = 'cat_gen';
UPDATE ticket_categories SET name = 'Premium Circle' WHERE id = 'cat_prem';
UPDATE ticket_categories SET name = 'VIP Lounge' WHERE id = 'cat_vip';
