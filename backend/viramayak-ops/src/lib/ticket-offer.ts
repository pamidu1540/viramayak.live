// SPDX-License-Identifier: MPL-2.0
const offerPrices = new Map([[1000, 890], [2000, 1780], [3000, 2670], [5000, 4450]]);

export function posOfferPrice(original: number, quantity: number): number {
  if (original === 2000) return 1500;
  if (original === 1000 && quantity >= 4) return 800;
  if (original === 1000 && quantity >= 2) return 900;
  return original;
}

export function ticketPrice(original: number, applyDiscount: boolean): number {
  return applyDiscount ? offerPrices.get(original) ?? original : original;
}
