// SPDX-License-Identifier: MPL-2.0
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');
const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/telegram-notifications.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
async function scenario(responses, change = {}) {
  const calls = [], reports = [], saved = [];
  const module = { exports: {} };
  vm.runInNewContext(source, { module, exports: module.exports, require: () => ({ reportErrorToHoneybadger: (...args) => reports.push(args) }),
    console: { info() {}, warn() {} }, Intl, AbortController, setTimeout, clearTimeout, TextDecoder,
    fetch: async (url, options) => { calls.push({ method: url.split('/').at(-1), payload: JSON.parse(options.body) });
      const [status, body] = responses.shift() || [500, {}]; return Response.json(body, { status }); },
  });
  await module.exports.notifyOrderApproved({ TELEGRAM_NOTIFICATIONS_ENABLED: 'true',
    TELEGRAM_BOT_TOKEN: '123456789:' + 'x'.repeat(40), TELEGRAM_CHAT_ID: '-123456',
    DB: { prepare() { return { bind(...args) { saved.push(args); return this; }, async run() {} }; } },
  }, { orderId: 'ord_fixture', referenceCode: 'TEST-001', attendeeName: 'Fixture Name', quantity: 3, amountDue: 7000,
    verifierName: 'Fixture Verifier', categoryCounts: [{ name: 'Premium', quantity: 2 }, { name: 'General', quantity: 1 }],
    messageId: 42, chatId: '-123456', ...change });
  return { calls, reports, saved };
}
(async () => {
  // Pending alerts run in Backbone; approval edits run in this separate Worker.
  const config = ts.parseConfigFileTextToJson('wrangler.jsonc', fs.readFileSync(path.join(__dirname, '../wrangler.jsonc'), 'utf8'));
  assert.equal(config.error, undefined);
  assert.equal(config.config.vars.TELEGRAM_NOTIFICATIONS_ENABLED, 'true', 'Ops must enable approval notifications independently of Backbone');
  const success = await scenario([[200, { ok: true }]]);
  assert.equal(success.calls.length, 1); assert.equal(success.calls[0].method, 'editMessageText');
  for (const label of ['Name: Fixture Name', 'Tickets: 3 total', 'Premium × 2', 'General × 1', 'Verified by: Fixture Verifier', 'Approved:']) assert.ok(success.calls[0].payload.text.includes(label));
  assert.equal(success.saved[0][1], 42);
  const same = await scenario([[400, { description: 'Bad Request: message is not modified' }]]);
  for (const decision of ['REJECTED', 'REJECTED_GRACE']) {
    const rejected = await scenario([[200, { ok: true }]], { decision, rejectionReason: 'Unclear receipt' });
    assert.equal(rejected.calls.length, 1);
    assert.equal(rejected.calls[0].method, 'editMessageText');
    assert.ok(rejected.calls[0].payload.text.includes(decision === 'REJECTED' ? 'ORDER REJECTED' : 'AWAITING REUPLOAD'));
    assert.ok(rejected.calls[0].payload.text.includes('Reviewed by: Fixture Verifier'));
    assert.ok(rejected.calls[0].payload.text.includes('Reason: Unclear receipt'));
    assert.equal(rejected.saved[0][3], decision);
  }
  assert.equal(same.calls.length, 1); assert.equal(same.saved.length, 1);
  for (const status of [429, 500, 503]) {
    const retryable = await scenario([[status, { ok: false }]]);
    assert.equal(retryable.calls.length, 1, 'temporary edit failure must not duplicate messages');
    assert.equal(retryable.reports.length, 1); assert.equal(retryable.saved.length, 0);
  }
  const deleted = await scenario([[400, { description: 'Bad Request: message to edit not found' }], [200, { ok: true, result: { message_id: 43 } }]]);
  assert.deepEqual(deleted.calls.map(c => c.method), ['editMessageText', 'sendMessage']); assert.equal(deleted.saved[0][1], 43);
  const invalid = await scenario([], { quantity: NaN }); assert.equal(invalid.calls.length, 0); assert.equal(invalid.reports.length, 1);
  console.log('Telegram approval passed: same-message updates, verifier/categories/count, unchanged edit, bounded fallback, failure capture and invalid payloads. No live message sent.');
})().catch(error => { console.error(error); process.exitCode = 1; });
