// SPDX-License-Identifier: MPL-2.0
export const CHECKOUT_WINDOW_MS = 15 * 60 * 1000;

export function checkoutSecondsRemaining(deadline: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

export function formatCheckoutTime(seconds: number): string {
  return `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}

export function restoreCheckoutDeadline(saved: unknown, cartKey: string, now = Date.now()): number {
  const value = saved as { cartKey?: unknown; deadline?: unknown } | null;
  return value?.cartKey === cartKey && typeof value.deadline === "number" &&
    Number.isFinite(value.deadline) && value.deadline > 0 && value.deadline <= now + CHECKOUT_WINDOW_MS
    ? value.deadline : now + CHECKOUT_WINDOW_MS;
}
