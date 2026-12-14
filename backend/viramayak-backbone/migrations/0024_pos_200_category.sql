-- SPDX-License-Identifier: MPL-2.0
-- Add a separate box-office allocation without altering existing category stock.
-- Re-running this insert must never replenish tickets already sold or held.
INSERT INTO ticket_categories
  (id, name, description, price, total_seats, available_seats, is_active)
VALUES
  ('cat_pos_200', 'STUDENT PASS 200', 'Available at the box office only', 200, 54, 54, 1)
ON CONFLICT(id) DO NOTHING;
