// SPDX-License-Identifier: MPL-2.0
interface BookedCategoryItem {
  category_id: string;
  quantity: number;
}

/** Match every pass to persisted category quantities without requiring seat data. */
export function assertBookedCategoryCounts(
  ticketCategoryIds: string[],
  categoryItems: BookedCategoryItem[],
): void {
  if (!ticketCategoryIds.length || ticketCategoryIds.length > 20 || !categoryItems.length) {
    throw new Error("Booked category quantities do not match");
  }
  const counts = new Map<string, number>();
  for (const item of categoryItems) {
    if (typeof item.category_id !== "string" || !item.category_id.trim() ||
        !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
      throw new Error("Invalid booked category quantity");
    }
    counts.set(item.category_id, (counts.get(item.category_id) || 0) + item.quantity);
  }
  for (const categoryId of ticketCategoryIds) {
    const remaining = counts.get(categoryId) || 0;
    if (remaining < 1) throw new Error("Booked category quantities do not match");
    counts.set(categoryId, remaining - 1);
  }
  if ([...counts.values()].some(count => count !== 0)) {
    throw new Error("Booked category quantities do not match");
  }
}
