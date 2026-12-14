// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkoutToken } from '../src/lib/checkout-auth.ts';

test('each purchase request obtains the current token', async () => {
  let token = 'reservation-token';
  const clerk = { user: { id: 'buyer' }, session: { getToken: async () => token } };
  assert.equal(await checkoutToken(clerk, 'buyer'), 'reservation-token');
  token = 'upload-token';
  assert.equal(await checkoutToken(clerk, 'buyer'), 'upload-token');
});

test('an account switch during token retrieval cannot submit the previous cart', async () => {
  const clerk = { user: { id: 'buyer' }, session: { getToken: async () => {
    clerk.user = { id: 'another-buyer' };
    return 'another-token';
  } } };
  await assert.rejects(checkoutToken(clerk, 'buyer'), /sign in again/i);
});

test('stalled auth rejects instead of leaving processing open indefinitely', async () => {
  const clerk = { user: { id: 'buyer' }, session: { getToken: () => new Promise(() => {}) } };
  await assert.rejects(checkoutToken(clerk, 'buyer', 10), /took too long/);
});

test('missing session or token cannot authorize a purchase', async () => {
  await assert.rejects(checkoutToken(undefined, 'buyer'), /sign in again/i);
  await assert.rejects(checkoutToken({ user: { id: 'buyer' }, session: { getToken: async () => null } }, 'buyer'), /sign in again/i);
});
