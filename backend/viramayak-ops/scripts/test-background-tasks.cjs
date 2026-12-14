// SPDX-License-Identifier: MPL-2.0
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { webcrypto } = require('node:crypto');

function load(file, stubs = {}, extra = {}) {
  const module = { exports: {} };
  const fullPath = path.join(__dirname, '../src', file);
  const source = ts.transpileModule(fs.readFileSync(fullPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const localRequire = (name) => {
    if (stubs[name]) return stubs[name];
    if (name.startsWith('./') || name.startsWith('../')) {
      const resolved = path.resolve(path.dirname(fullPath), name);
      const tsPath = resolved.endsWith('.ts') ? resolved : `${resolved}.ts`;
      if (fs.existsSync(tsPath)) {
        return load(path.relative(path.join(__dirname, '../src'), tsPath), stubs, extra);
      }
    }
    return require(name);
  };
  vm.runInNewContext(source, {
    module, exports: module.exports, require: localRequire,
    console, Buffer, crypto: webcrypto, TextEncoder, URL, URLSearchParams, AbortSignal,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'), setTimeout,
    ...extra,
  });
  return module.exports;
}

async function main() {
  let emailCalls = 0, drCalls = 0, emailFails = false, sent = false, drFails = false;
  let ocrResult = { raw_text: 'receipt' }, taskAttempt = 1;
  let telegramFails = false, telegramCalls = 0, activeTaskMessage = null;
  let ocrStatus = 'UNDER_REVIEW', currentSlip = 'new-slip';
  const notices = [];
  let resolveDr;
  let drGate = Promise.resolve();
  const bindings = [];
  const taskStore = new Map();
  const db = {
    prepare(sql) {
      let args;
      return {
        bind(...values) { args = values; return this; },
        async first() {
          if (sql.includes('SELECT status, slip_r2_key')) return { status: ocrStatus, slip_r2_key: currentSlip };
          if (sql.includes('background_tasks')) {
            return taskStore.get(args[0]) || { message: JSON.stringify(activeTaskMessage || message), attempts: taskAttempt };
          }
          if (sql.includes('background_task_actions')) {
            return null;
          }
          if (sql.includes('EMAIL_CONFIRMATION_SENT')) return sent ? { id: 1 } : null;
          return { status: 'APPROVED', quantity: 1, reference_code: 'TEST', created_at: '2026-01-01' };
        },
        async all() { return { results: [{ id: 'ticket-test' }] }; },
        async run() {
          bindings.push({ sql, args });
          if (sql.includes('INSERT') && sql.includes('background_tasks') && args) {
            taskStore.set(args[0], { message: args[2], attempts: taskAttempt });
          }
          return { meta: { changes: 1 } };
        },
      };
    },
  };
  const { processBundledTask, handleQueueBatch } = load('queue/consumer.ts', {
    '../lib/cloudflare': {
      async sendResendEmail(key, payload) {
        emailCalls++;
        assert.ok(payload.idempotencyKey);
        return emailFails ? { error: 'test failure' } : { id: 'email-test' };
      },
      async syncTransactionToGoogleForm(env, ctx, payload) {
        drCalls++;
        assert.equal(payload.eventId, 'event-test');
        await drGate;
        return { synced: !drFails, status: drFails ? 'NETWORK_ERROR' : 'SYNCED' };
      },
    },
    '../engines/ticket-pass-engine': {
      generateEmailHtml: () => '<p>Pass</p>', generateRejectionEmailHtml: () => '<p>Rejected</p>',
      generateTicketPdf: async () => new Uint8Array([1, 2, 3]),
    },
    '../lib/ocr': { runGeminiVisionOcr: async () => ocrResult },
    '../lib/telegram-notifications': { async deliverPendingOrderNotification() {
      telegramCalls++;
      if (telegramFails) throw new Error('Telegram timeout');
    } },
    '../lib/honeybadger': { reportErrorToHoneybadger(error) { notices.push(error.message); } },
  });
  const message = {
    eventId: 'event-test', eventType: 'ORDER_APPROVED', orderId: 'order-test', timestamp: 1,
    actions: ['DISPATCH_EMAIL', 'SYNC_DR'],
    payload: { emailData: { template: 'CONFIRMATION', recipient: 'test@example.invalid', subject: 'Pass', orderInfo: {} }, drSyncPayload: {} },
  };
  const env = { DB: db, RESEND_API_KEY: 'test-only', BUCKET: { get: async () => ({ arrayBuffer: async () => new ArrayBuffer(0) }) } };
  sent = true;
  await processBundledTask(message, env);
  assert.equal(emailCalls, 0);
  assert.equal(drCalls, 1, 'a previously sent email must not skip DR');
  sent = false;
  emailFails = true;
  await assert.rejects(processBundledTask(message, env));
  assert.equal(drCalls, 2, 'email failure must not prevent DR');
  emailFails = false;
  drFails = true;
  let acked = false, retry;
  await handleQueueBatch({ messages: [{ body: message, id: 'queue-test', attempts: 2, ack() { acked = true; }, retry(options) { retry = options; } }] }, env);
  assert.equal(acked, false);
  assert.equal(retry.delaySeconds, 30);
  drFails = false;
  drGate = new Promise((resolve) => { resolveDr = resolve; });
  let completed = false;
  const waiting = processBundledTask({ ...message, actions: ['SYNC_DR'] }, env).then(() => { completed = true; });
  await Promise.resolve();
  assert.equal(completed, false, 'DR must finish before task completion');
  resolveDr();
  await waiting;
  await processBundledTask({ ...message, actions: ['RUN_SLIP_OCR'], payload: { slipKey: 'new-slip' } }, env);
  const ocrWrite = bindings.find((item) => item.sql.includes('slip_ocr_text'));
  assert.ok(ocrWrite.sql.includes('AND slip_r2_key = ?'));
  assert.equal(ocrWrite.args[2], 'new-slip');
  assert.equal(JSON.parse(ocrWrite.args[0]).raw_text, 'receipt', 'persist the structured OCR result for cockpit parsing');

  const ocrTask = { ...message, eventId: 'ocr-recovery', actions: ['RUN_SLIP_OCR'], payload: { slipKey: 'new-slip' } };
  ocrResult = { raw_text: 'Manual review available', fallback: true, retryable: true };
  notices.length = 0;
  bindings.length = 0;
  await assert.rejects(processBundledTask(ocrTask, env));
  assert.ok(bindings.some(row => row.sql.includes("THEN 'FAILED' ELSE 'RETRY'")), 'provider outage must schedule a durable retry');
  assert.ok(!bindings.some(row => row.sql.includes('INSERT OR IGNORE INTO background_task_actions')), 'temporary fallback must not complete the OCR action');
  assert.equal(notices.length, 0, 'transient provider outage must not create an alert on each attempt');
  taskAttempt = 4;
  bindings.length = 0;
  await processBundledTask(ocrTask, env);
  assert.ok(bindings.some(row => row.sql.includes("SET status = 'DONE'")), 'bounded retries eventually retain manual fallback and stop');
  assert.equal(notices.length, 1, 'exhaustion reports one actionable failure');
  taskAttempt = 2;
  ocrResult = { raw_text: 'Recovered receipt', fallback: false };
  bindings.length = 0;
  await processBundledTask(ocrTask, env);
  assert.ok(bindings.some(row => row.sql.includes('slip_ocr_text') && row.args[0].includes('Recovered receipt')), 'a later successful attempt replaces the fallback');
  ocrStatus = 'APPROVED';
  bindings.length = 0;
  await processBundledTask(ocrTask, env);
  assert.ok(!bindings.some(row => row.sql.includes('UPDATE orders')), 'manual decisions must stop obsolete OCR retries');
  ocrStatus = 'UNDER_REVIEW'; currentSlip = 'replacement-slip';
  bindings.length = 0;
  await processBundledTask(ocrTask, env);
  assert.ok(!bindings.some(row => row.sql.includes('UPDATE orders')), 'replacement receipts must not be overwritten by an old job');

  const telegramTask = {
    ...message, eventId: 'telegram-retry', eventType: 'SLIP_UPLOADED',
    actions: ['SEND_TELEGRAM_PENDING'], payload: { slipKey: 'replacement-slip', receiptReplaced: false },
  };
  activeTaskMessage = telegramTask;
  notices.length = 0;
  telegramFails = true;
  taskAttempt = 1;
  bindings.length = 0;
  await assert.rejects(processBundledTask(telegramTask, env), (error) => error.name === 'TelegramRetryPending');
  assert.equal(telegramCalls, 1);
  assert.ok(bindings.some(row => row.sql.includes("THEN 'FAILED' ELSE 'RETRY'")), 'Telegram timeout must retain the durable task for retry');
  assert.ok(!bindings.some(row => row.sql.includes('INSERT OR IGNORE INTO background_task_actions')), 'failed Telegram delivery must not be marked complete');
  assert.equal(notices.length, 0, 'transient Telegram timeout must not page on each retry');
  telegramFails = false;
  taskAttempt = 2;
  bindings.length = 0;
  await processBundledTask(telegramTask, env);
  assert.equal(telegramCalls, 2);
  assert.ok(bindings.some(row => row.sql.includes('INSERT OR IGNORE INTO background_task_actions')), 'successful Telegram retry must complete its action receipt');
  const exhaustedTelegramTask = { ...telegramTask, eventId: 'telegram-exhausted' };
  activeTaskMessage = exhaustedTelegramTask;
  telegramFails = true;
  taskAttempt = 8;
  bindings.length = 0;
  notices.length = 0;
  await assert.rejects(processBundledTask(exhaustedTelegramTask, env));
  assert.equal(notices.length, 1, 'exhausted Telegram retries must produce one actionable Honeybadger report');
  assert.ok(bindings.some(row => row.sql.includes("THEN 'FAILED' ELSE 'RETRY'")), 'exhausted Telegram task must be marked failed');

  let pending, requestHeaders;
  const integration = load('lib/cloudflare.ts', {}, {
    fetch: async (url, init) => { requestHeaders = init.headers; return new Response(JSON.stringify({ success: true, id: 'test' })); },
  });
  const promise = integration.syncTransactionToGoogleForm(
    { GOOGLE_FORM_URL: 'https://example.invalid/macros/s/test/exec', GOOGLE_FORM_HMAC_SECRET: 'test-only-'.repeat(4) },
    { waitUntil(p) { pending = p; } },
    { eventType: 'ORDER_CREATED', orderId: 'order-test', eventId: 'event-test' },
  );
  assert.equal(promise, pending, 'HTTP background work and queue must await the same promise');
  assert.equal((await promise).synced, true);
  for (const status of [401, 403, 200]) {
    const blocked = load('lib/cloudflare.ts', {}, {
      fetch: async () => new Response('<html>Google sign-in</html>', {
        status, headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
    });
    const result = await blocked.syncTransactionToGoogleForm(
      { GOOGLE_FORM_URL: 'https://example.invalid/macros/s/test/exec', GOOGLE_FORM_HMAC_SECRET: 'test-only-'.repeat(4) },
      { waitUntil() {} },
      { eventType: 'POS_TICKET_ISSUED', orderId: 'order-test', eventId: 'event-test' },
    );
    assert.equal(result.synced, false);
    assert.equal(result.status, 'CONFIGURATION_ERROR');
  }
  await integration.sendResendEmail('test-only', { to: 'test@example.invalid', subject: 'Test', html: 'Test', idempotencyKey: 'event-test' });
  assert.equal(requestHeaders['Idempotency-Key'], 'event-test');
  console.log('Background delivery regression checks passed (email, DR, Telegram retry, OCR and promise lifetime).');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
