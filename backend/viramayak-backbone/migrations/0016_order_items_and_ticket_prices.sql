-- SPDX-License-Identifier: MPL-2.0
-- Preserve legacy JSON for compatibility; new writes maintain both representations.
ALTER TABLE issued_tickets ADD COLUMN unit_price REAL;
CREATE INDEX IF NOT EXISTS idx_order_items_category_order ON order_items(category_id, order_id);

-- Existing linked seat orders can be represented precisely by category and seat.
WITH missing_orders AS MATERIALIZED (
  SELECT o.id FROM orders o WHERE NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id)
)
INSERT OR IGNORE INTO order_items(id, order_id, category_id, seat_id, unit_price, quantity)
SELECT 'oi_' || o.id || '_' || s.id, o.id, s.category_id, s.id,
       CASE WHEN o.amount_due = 0 THEN 0 ELSE c.price END, 1
FROM orders o JOIN missing_orders m ON m.id = o.id
JOIN seats s ON s.order_id = o.id JOIN ticket_categories c ON c.id = s.category_id;

-- Closed orders without linked seats retain their historical category quantities.
WITH missing_orders AS MATERIALIZED (
  SELECT o.id FROM orders o WHERE NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id)
)
INSERT OR IGNORE INTO order_items(id, order_id, category_id, unit_price, quantity)
SELECT 'oi_' || o.id || '_' || c.id, o.id, c.id,
       CASE WHEN o.amount_due = 0 THEN 0 ELSE c.price END,
       SUM(CAST(json_extract(j.value, '$.quantity') AS INTEGER))
FROM orders o, json_each(CASE WHEN json_valid(o.items_json) THEN o.items_json ELSE '[]' END) j
JOIN ticket_categories c ON c.id = json_extract(j.value, '$.categoryId')
WHERE o.id IN (SELECT id FROM missing_orders)
  AND CAST(json_extract(j.value, '$.quantity') AS INTEGER) BETWEEN 1 AND 20
GROUP BY o.id, c.id;

INSERT OR IGNORE INTO order_items(id, order_id, category_id, unit_price, quantity)
SELECT 'oi_' || o.id || '_' || o.category_id, o.id, o.category_id,
       o.amount_due / o.quantity, o.quantity
FROM orders o WHERE o.quantity > 0 AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id);

UPDATE issued_tickets SET unit_price = COALESCE(
  (SELECT i.unit_price FROM order_items i WHERE i.order_id = issued_tickets.order_id
    AND i.category_id = issued_tickets.category_id LIMIT 1),
  (SELECT c.price FROM ticket_categories c WHERE c.id = issued_tickets.category_id))
WHERE unit_price IS NULL;
