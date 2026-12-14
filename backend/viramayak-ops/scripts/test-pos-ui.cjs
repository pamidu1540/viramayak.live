// SPDX-License-Identifier: MPL-2.0
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const ts = require('typescript');
const root = path.resolve(__dirname, '../src');
const client = fs.readFileSync(path.join(root, 'pos-client.js'), 'utf8');
const ast = ts.createSourceFile('pos-client.js', client, ts.ScriptTarget.Latest, true);
const functions = new Map();
function walk(node) {
  if (ts.isFunctionDeclaration(node) && node.name) functions.set(node.name.text, node.getText(ast));
  ts.forEachChild(node, walk);
}
walk(ast);
const elements = new Map();
const element = id => {
  if (!elements.has(id)) elements.set(id, { value: '', innerText: '', innerHTML: '', disabled: false, hidden: true });
  return elements.get(id);
};
const notices = [];
let reconnects = 0;
const availabilityError = 'Ticket availability could not be loaded. Reconnecting automatically.';
const posErrorText = element('pos-error-text');
const posFormError = { classList: { contains: () => element('pos-form-error').hidden } };
const context = {
  Date, Number, String, Array, Math, Response, console, AbortController, AbortSignal, DOMException, TypeError,
  counterReadDeadlineMs: 8000, scheduleCounterReadRetry() { reconnects++; },
  crypto: webcrypto, TextEncoder, lastIssuanceIntent: null,
  sessionStorage: { getItem() { throw Error('Storage disabled'); }, setItem() { throw Error('Storage disabled'); } },
  acquireStateLock() {}, releaseStateLock() {}, handleIssuanceSuccess() {},
  setTimeout: (callback, delay) => delay < 1000 ? queueMicrotask(callback) : 0,
  clearTimeout() {},
  navigator: { onLine: true }, readTransportFailures: new Set(),
  categoryLoadActive: false, categoriesReady: true, availabilityError, posErrorText, posFormError,
  offerPrices: new Map([[1000, 890], [2000, 1780], [3000, 2670], [5000, 4450]]),
  showError(message) { posErrorText.innerText = message; element('pos-form-error').hidden = false; },
  hideError() { element('pos-form-error').hidden = true; },
  updateCartSummary() {},
  document: { getElementById: element }, categoriesData: {},
  activityEntries: [], revokedActivityEntries: null, activityPage: 1, activityFilter: 'all', activityHasLoaded: false,
  activityLoadActive: false, activitySearch: element('activity-search'),
  activitySort: element('activity-sort'), activityPageSize: element('activity-page-size'),
  activityPageSelect: element('activity-page'), posAuditCount: element('pos-audit-count'),
  posAuditList: element('pos-audit-list'), API_BASE: 'https://fixture.invalid',
  window: { location: { origin: 'https://fixture.invalid' }, Honeybadger: { notify: error => notices.push(error) } }, lockModal() {},
};
vm.createContext(context);
for (const name of ['posFetch', 'reportReadFailure', 'loadCategories', 'checkoutPrice', 'executePosIssuance', 'escapeHtml', 'activityTimestamp', 'buildActivityPage', 'renderActivityEntry', 'renderActivityLog', 'loadActivityLog'])
  vm.runInContext(functions.get(name), context);
const entries = Array.from({ length: 12 }, (_, i) => ({
  id: String(i), referenceCode: 'REF' + i, attendeeName: i === 0 ? 'Alice' : 'Guest ' + i,
  quantity: 1, amountDue: i * 200, paymentMethod: 'CASH',
  activityAt: '2026-11-05 12:' + String(i).padStart(2, '0') + ':00',
  eventType: i === 2 ? 'ORDER_REVOKED' : 'SALE', status: 'APPROVED', items: [],
}));
const options = { filter: 'all', search: '', sort: 'newest', pageSize: 5, page: 1 };
let result = context.buildActivityPage(entries, options);
assert.equal(result.pages, 3);
assert.equal(result.entries[0].id, '11');
assert.equal(context.buildActivityPage(entries, { ...options, page: 3 }).entries.length, 2);
assert.equal(context.buildActivityPage(entries, { ...options, page: 999 }).page, 3);
assert.equal(context.buildActivityPage(entries, { ...options, sort: 'oldest' }).entries[0].id, '0');
assert.equal(context.buildActivityPage(entries, { ...options, sort: 'amount-high' }).entries[0].amountDue, 2200);
assert.equal(context.buildActivityPage(entries, { ...options, sort: 'amount-low' }).entries[0].amountDue, 0);
assert.equal(context.buildActivityPage(entries, { ...options, sort: 'name' }).entries[0].attendeeName, 'Alice');
assert.equal(context.buildActivityPage(entries, { ...options, filter: 'revoked' }).total, 1);
assert.equal(context.buildActivityPage(entries, { ...options, filter: 'sale' }).total, 11);
const revokedSale = { ...entries[0], status: 'REVOKED', eventType: 'SALE' };
assert.equal(context.buildActivityPage([revokedSale], { ...options, filter: 'revoked' }).total, 1,
  'Revoked filter must include historical sales marked revoked without a separate event');
assert.equal(context.buildActivityPage([revokedSale], { ...options, filter: 'sale' }).total, 0,
  'Revoked sales should not appear as current sales');
assert.match(context.renderActivityEntry(revokedSale), /Sale · revoked later/);
assert.equal(context.buildActivityPage(entries, { ...options, search: 'alice' }).total, 1);
assert.equal(context.buildActivityPage(entries, { ...options, search: 'REF11' }).total, 1);
assert.equal(context.buildActivityPage([], options).pages, 1);
assert.equal(context.activityTimestamp({ createdAt: 'invalid' }), 0);
assert.equal(entries[0].id, '0', 'sorting must not mutate the feed');
const hostile = context.renderActivityEntry({ ...entries[2], attendeeName: '<img src=x onerror=alert(1)>', reason: '<script>bad()</script>', operator: '<b>actor</b>', items: [{ name: '" onmouseover="bad', quantity: 1 }] });
assert.doesNotMatch(hostile, /<img|<script>|<b>actor|title="" onmouseover/);
assert.match(hostile, /&lt;script&gt;/);
assert.match(context.renderActivityEntry({ ...entries[0], status: 'REVOKED' }), /revoked later/);

async function main() {
  context.categoriesData = { cat_std: { price: 1000 }, cat_vip: { price: 5000 }, cat_gen: { price: 2000 }, cat_pos_200: { price: 200 } };
  const mixedCart = ['cat_std', 'cat_vip', 'cat_gen', 'cat_gen'];
  const total = discount => mixedCart.reduce((sum, id) => sum + context.checkoutPrice(id, 'CASH', discount), 0);
  assert.equal(total(false), 10000);
  assert.equal(total(true), 8900);
  assert.equal(context.checkoutPrice('cat_pos_200', 'CARD', true), 200);
  assert.equal(context.checkoutPrice('cat_vip', 'COMPLIMENTARY', false), 0);
  const fetchWithRetry = context.posFetch;
  let fetchCalls = 0;
  context.window.fetch = async () => {
    fetchCalls++;
    throw new TypeError('Failed to fetch');
  };
  context.posFetch = fetchWithRetry;
  await context.loadActivityLog();
  await context.loadActivityLog();
  assert.equal(fetchCalls, 4, 'read failures get one retry per refresh');
  assert.equal(notices.length, 1, 'a continuing transport failure is reported once');
  assert.equal(reconnects, 2, 'a failed refresh schedules recovery before the next regular poll');
  context.navigator.onLine = false;
  await context.loadActivityLog();
  assert.equal(fetchCalls, 4, 'offline refresh must not issue requests');
  context.navigator.onLine = true;
  await assert.rejects(fetchWithRetry('/api/pos/issue', { method: 'POST' }), TypeError);
  assert.equal(fetchCalls, 5, 'issuance must not retry automatically');
  const standardTimer = context.setTimeout;
  let expire;
  context.setTimeout = (callback, delay) => { assert.equal(delay, 45_000); expire = callback; };
  context.window.fetch = (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  const timedOut = fetchWithRetry('/api/pos/issue', { method: 'POST' }, 45_000);
  expire();
  await assert.rejects(timedOut, { name: 'TimeoutError' });
  context.setTimeout = standardTimer;
  let readAttempts = 0;
  context.setTimeout = (callback, delay) => {
    if (delay === 8000 && readAttempts === 0) queueMicrotask(callback);
    else if (delay < 1000) queueMicrotask(callback);
  };
  context.window.fetch = (_url, { signal }) => {
    if (++readAttempts === 1) return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    return Promise.resolve(Response.json({ categories: [] }));
  };
  assert.equal((await fetchWithRetry('/api/pos/categories', {}, 8000)).status, 200);
  assert.equal(readAttempts, 2, 'timed-out availability read recovers with one retry');
  context.setTimeout = standardTimer;
  let gatewayAttempts = 0;
  context.window.fetch = async () => ++gatewayAttempts === 1
    ? new Response('Temporary outage', { status: 503 })
    : Response.json({ categories: [] });
  assert.equal((await fetchWithRetry('/api/pos/categories', {}, 8000)).status, 200);
  assert.equal(gatewayAttempts, 2, 'a temporary inventory response is retried');
  assert.equal(notices.length, 1, 'a recovered HTTP response does not create a notice');
  const sentKeys = [];
  context.posFetch = async (_url, options, deadline) => {
    assert.equal(deadline, 45_000);
    sentKeys.push(JSON.parse(options.body).idempotencyKey);
    if (sentKeys.length === 1) throw new DOMException('POS request timed out', 'TimeoutError');
    if (sentKeys.length === 2) return Response.json({}, { status: 409 });
    return Response.json({ order: { referenceCode: 'VMKFIXTURE' } });
  };
  const sale = { itemsPayload: [{ categoryId: 'cat_std', quantity: 1 }], attendeeName: 'Fixture', paymentMethod: 'CASH', expectedAmount: 1000 };
  await context.executePosIssuance(sale);
  assert.match(posErrorText.innerText, /Sale status is unconfirmed/);
  assert.equal(sentKeys.length, 1);
  await context.executePosIssuance(sale);
  await context.executePosIssuance(sale);
  assert.equal(new Set(sentKeys).size, 1, 'the same sale keeps its key after timeout and conflict even without storage');
  assert.equal(context.lastIssuanceIntent, null);
  context.posFetch = fetchWithRetry;
  context.window.fetch = async () => Response.json({ activities: [] });
  await context.loadActivityLog();
  assert.equal(context.readTransportFailures.size, 0, 'a successful refresh resets the transport notice');
  assert.equal(element('activity-error').hidden, true);
  notices.length = 0;
  context.window.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await context.loadCategories();
  await context.loadCategories();
  assert.equal(context.categoriesReady, false, 'unverified availability disables issuance');
  assert.equal(posErrorText.innerText, availabilityError);
  assert.equal(notices.length, 1);
  context.window.fetch = async () => Response.json({ categories: [{ id: 'cat_std', available_seats: 2 }] });
  await context.loadCategories();
  assert.equal(context.categoriesReady, true);
  assert.equal(context.categoriesData.cat_std.available_seats, 2);
  assert.equal(element('pos-form-error').hidden, true, 'recovery clears the availability warning');
  context.window.fetch = async () => Response.json({ categories: null });
  await context.loadCategories();
  assert.equal(notices.length, 2, 'invalid server data is still reported');
  notices.length = 0;
  context.activityPageSize.value = '5';
  context.activitySort.value = 'newest';
  let release, calls = 0;
  const pending = new Promise(resolve => release = resolve);
  context.posFetch = async () => { calls++; await pending; return Response.json({ activities: entries }); };
  const first = context.loadActivityLog();
  await context.loadActivityLog();
  assert.equal(calls, 1, 'manual refresh must share the existing overlap guard');
  release(); await first;
  assert.equal(context.activityHasLoaded, true);
  assert.equal(context.posAuditCount.innerText, '12');
  const previous = context.posAuditList.innerHTML;
  context.posFetch = async () => { throw Error('Synthetic refresh failure'); };
  await context.loadActivityLog();
  assert.equal(context.posAuditList.innerHTML, previous, 'failed refresh preserves activity');
  assert.equal(element('activity-error').hidden, false);
  assert.equal(context.activityLoadActive, false);
  assert.equal(notices.length, 1);
  context.activityPage = 3;
  context.posFetch = async () => Response.json({ activities: entries.slice(0, 1) });
  await context.loadActivityLog();
  assert.equal(context.activityPage, 1, 'feed shrink clamps page');
  assert.equal(element('activity-error').hidden, true);
  context.activityFilter = 'revoked';
  let requestedUrl;
  context.posFetch = async url => { requestedUrl = url; return Response.json({ activities: [revokedSale] }); };
  await context.loadActivityLog();
  assert.match(requestedUrl, /\?view=revoked$/);
  assert.equal(context.revokedActivityEntries.length, 1);
  assert.match(context.posAuditList.innerHTML, /revoked later/);
  assert.equal(context.activityEntries.length, 1, 'revoked feed must not replace the recent-sales cache');
  context.activityFilter = 'all';
  let finishRecent;
  const recentPending = new Promise(resolve => finishRecent = resolve);
  const urls = [];
  context.posFetch = async url => {
    urls.push(url);
    if (!url.includes('view=revoked')) await recentPending;
    return Response.json({ activities: url.includes('view=revoked') ? [revokedSale] : entries });
  };
  const recentRefresh = context.loadActivityLog();
  context.activityFilter = 'revoked';
  finishRecent(); await recentRefresh;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(urls.length, 2, 'changing tabs during a refresh must fetch the selected feed afterward');
  assert.match(urls[1], /view=revoked/);
  assert.match(context.posAuditList.innerHTML, /revoked later/);
  const html = fs.readFileSync(path.join(root, 'pages/index.astro'), 'utf8');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, id] of client.matchAll(/getElementById\("([^"]+)"\)/g))
    assert.ok(ids.includes(id), 'Missing POS client hook: ' + id);
  assert.ok(html.includes('id="pos-nic"'));
  assert.equal((html.match(/class="customer-field"/g) || []).length, 4);
  assert.ok(html.includes('class="checkout-flow"'));
  assert.ok(html.includes('class="checkout-inputs"'));
  assert.ok(html.includes('class="checkout-review"'));
  assert.deepEqual([...html.matchAll(/class="category cat-card" data-cat="([^"]+)"/g)].map(match => match[1]),
    ['cat_pos_200', 'cat_std', 'cat_gen', 'cat_prem', 'cat_vip']);
  assert.ok(html.indexOf('class="panel activity-panel"') > html.indexOf('</aside>'));
  assert.doesNotMatch(html, /Sample Guest|DESIGN PREVIEW|demo-state|Local UI preview/);
  console.log('POS UI passed: live DOM hooks, pagination/sorting/filtering, revocation labels, escaping, refresh overlap, preserved failure data and shrinking feeds.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
