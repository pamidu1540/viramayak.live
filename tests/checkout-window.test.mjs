// SPDX-License-Identifier: MPL-2.0
import test from "node:test";
import assert from "node:assert/strict";
import { CHECKOUT_WINDOW_MS, checkoutSecondsRemaining, formatCheckoutTime, restoreCheckoutDeadline } from "../src/lib/checkout-window.ts";

test("checkout starts at fifteen minutes and counts elapsed time across inactive tabs", () => {
  const now = 1000000;
  const deadline = restoreCheckoutDeadline(null, "cart", now);
  assert.equal(deadline, now + CHECKOUT_WINDOW_MS);
  assert.equal(formatCheckoutTime(checkoutSecondsRemaining(deadline, now)), "15:00");
  assert.equal(formatCheckoutTime(checkoutSecondsRemaining(deadline, now + 61000)), "13:59");
  assert.equal(formatCheckoutTime(checkoutSecondsRemaining(deadline, deadline + 1000)), "00:00");
});

test("reload preserves an expired deadline until availability is explicitly rechecked", () => {
  assert.equal(restoreCheckoutDeadline({ cartKey: "cart", deadline: 500 }, "cart", 1000), 500);
});

test("changed carts and corrupt or excessive deadlines start a fresh window", () => {
  for (const saved of [{ cartKey: "other", deadline: 500 }, { cartKey: "cart", deadline: Infinity }, { cartKey: "cart", deadline: "500" }, { cartKey: "cart", deadline: 999999999 }]) {
    assert.equal(restoreCheckoutDeadline(saved, "cart", 1000), 1000 + CHECKOUT_WINDOW_MS);
  }
});
