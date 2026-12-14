-- SPDX-License-Identifier: MPL-2.0
-- Migration 0005: Official Auditorium Seating Layout & Tier Pricing Realignment
-- Replaces old tiers with the 4 official public tiers:
-- 1. Standard Pass (Wings A, B, C) - 1,000 LKR (476 seats)
-- 2. General Pass (Wing D) - 2,000 LKR (312 seats)
-- 3. Premium Pass (Premium Center) - 3,000 LKR (55 seats)
-- 4. VIP Pass (VIP Center) - 5,000 LKR (10 seats)
-- Total Public Storefront Capacity: 853 Seats
-- Balcony (200/-) and Reserved (19 seats) are excluded from the public storefront.
-- Student Pass (500/-) is deactivated/retired.

UPDATE ticket_categories SET is_active = 0 WHERE id = 'cat_stu';

INSERT OR REPLACE INTO ticket_categories (id, name, description, price, total_seats, available_seats, is_active)
VALUES
  ('cat_std', 'Standard Pass', 'Auditorium seating across Left & Right Wings A, B, and C with full live concert access', 1000, 476, 476, 1),
  ('cat_gen', 'General Pass', 'Tiered auditorium seating in Left & Right Wing D with elevated stage sightlines', 2000, 312, 312, 1),
  ('cat_prem', 'Premium Pass', 'Central auditorium seating with balanced acoustics and prime viewing angle', 3000, 55, 55, 1),
  ('cat_vip', 'VIP Pass', 'Front-row VIP Center lounge seating with priority fast-track entrance and complimentary drink', 5000, 10, 10, 1);
