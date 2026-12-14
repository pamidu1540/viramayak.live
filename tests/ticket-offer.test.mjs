// SPDX-License-Identifier: MPL-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { OFFER_START, OFFER_END, ticketPrice } from "../src/lib/ticket-offer.ts";

test("15/16 offer applies only during the 24-hour Sri Lanka window", () => {
  assert.equal(new Date(OFFER_START).toISOString(), "2026-11-15T06:30:00.000Z");
  assert.equal(new Date(OFFER_END).toISOString(), "2026-11-16T06:30:00.000Z");
  const tiers = [
    [1000, 1, 1000], [1000, 2, 900], [1000, 3, 900], [1000, 4, 800],
    [2000, 1, 1500], [2000, 4, 1500], [3000, 4, 3000], [5000, 4, 5000],
  ];
  for (const [original, quantity, expected] of tiers) {
    assert.equal(ticketPrice(original, OFFER_START - 1, quantity), original);
    assert.equal(ticketPrice(original, OFFER_START, quantity), expected);
    assert.equal(ticketPrice(original, OFFER_END - 1, quantity), expected);
    assert.equal(ticketPrice(original, OFFER_END, quantity), original);
  }
});
