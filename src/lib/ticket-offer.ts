// SPDX-License-Identifier: MPL-2.0
// Sri Lanka time. The final instant is exclusive.
export const OFFER_START = Date.parse("2026-11-15T12:00:00+05:30");
export const OFFER_END = Date.parse("2026-11-16T12:00:00+05:30");

export function offerActive(at: number): boolean {
  return at >= OFFER_START && at < OFFER_END;
}

export function ticketPrice(original: number, at: number, quantity: number): number {
  if (!offerActive(at)) return original;
  if (original === 2000) return 1500;
  if (original === 1000 && quantity >= 4) return 800;
  if (original === 1000 && quantity >= 2) return 900;
  return original;
}
