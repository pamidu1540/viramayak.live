// SPDX-License-Identifier: MPL-2.0
export interface ReservedOrderItem {
  categoryId: string;
  quantity: number;
  unitPrice: number;
}

/** Dual-write normalized ownership while legacy JSON remains readable. */
export function prepareOrderItems(
  db: D1Database,
  orderId: string,
  items: ReservedOrderItem[],
  seats: Array<{ id: string; category_id: string }> = [],
): D1PreparedStatement[] {
  if (
    items.some(
      (item) =>
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        !Number.isFinite(item.unitPrice) ||
        item.unitPrice < 0,
    )
  ) {
    throw new Error("Invalid normalized order items");
  }
  if (
    seats.length &&
    (seats.length !== items.reduce((sum, item) => sum + item.quantity, 0) ||
      items.some(
        (item) =>
          seats.filter((seat) => seat.category_id === item.categoryId).length !== item.quantity,
      ))
  ) {
    throw new Error("Normalized seat quantities do not match categories");
  }
  return items.flatMap((item) => {
    const ownedSeats = seats.filter((seat) => seat.category_id === item.categoryId);
    return (
      ownedSeats.length
        ? ownedSeats.map((seat) => ({ seatId: seat.id, quantity: 1 }))
        : [{ seatId: null, quantity: item.quantity }]
    ).map((row) =>
      db
        .prepare(
          "INSERT INTO order_items (id, order_id, category_id, seat_id, unit_price, quantity) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(
          `oi_${orderId}_${row.seatId || item.categoryId}`,
          orderId,
          item.categoryId,
          row.seatId,
          item.unitPrice,
          row.quantity,
        ),
    );
  });
}
