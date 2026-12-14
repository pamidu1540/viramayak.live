// SPDX-License-Identifier: MPL-2.0
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto').webcrypto;
const ts = require('typescript');
const repo = path.resolve(__dirname, '..');

function loadModules(extra = {}) {
  const modules = new Map();
  function load(file) {
    if (modules.has(file)) return modules.get(file).exports;
    const module = { exports: {} }; modules.set(file, module);
    const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    vm.runInNewContext(output, {
      module, exports: module.exports,
      require(id) { return id.startsWith('.') ? load(path.resolve(path.dirname(file), id + '.ts')) : require(require.resolve(id, { paths: [repo] })); },
      console, Date, Error, URL, URLSearchParams, Request, Response, Headers, Blob, FormData, TextEncoder, TextDecoder,
      crypto, Uint8Array, ArrayBuffer, AbortSignal, atob, btoa, Buffer, setTimeout, clearTimeout,
      fetch: async () => Response.json({ success: true, hostname: 'fixture.invalid', action: 'booking_create' }),
      ...extra,
    }, { filename: file });
    return module.exports;
  }
  return load;
}

function d1Adapter(sqlite, hooks = {}) {
  return {
    prepare(sql) {
      assert.doesNotMatch(sql, /(?:FROM|UPDATE|INTO)\s+seats\b/i, "Category bookings must not depend on physical seats");
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async all() { return { results: sqlite.prepare(sql).all(...args) }; },
        async first() { return sqlite.prepare(sql).get(...args) || null; },
        async run() {
          const result = sqlite.prepare(sql).run(...args);
          return { success: true, meta: { changes: Number(result.changes) } };
        },
      };
    },
    async batch(statements) {
      if (hooks.batch) await hooks.batch();
      sqlite.exec('BEGIN');
      let results;
      try { results = []; for (const statement of statements) results.push(await statement.run()); sqlite.exec('COMMIT'); }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
      if (hooks.afterCommit) await hooks.afterCommit();
      return results;
    },
  };
}

async function main() {
  const sqlite = new DatabaseSync(':memory:', { enableDoubleQuotedStringLiterals: true });
  sqlite.exec('PRAGMA foreign_keys=ON');
  for (const migration of fs.readdirSync(path.join(repo, 'migrations')).filter(name => name.endsWith('.sql')).sort()) sqlite.exec(fs.readFileSync(path.join(repo, 'migrations', migration), 'utf8'));
  const pending = [], objects = new Map();
  const secret = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex');
  const env = {
    DB: d1Adapter(sqlite), ENVIRONMENT: 'test', TICKET_HMAC_SECRET: secret,
    TURNSTILE_SECRET: secret, TURNSTILE_HOSTNAMES: 'fixture.invalid',
    BUCKET: { async put(key, data) { objects.set(key, new Uint8Array(data)); }, async delete(key) { objects.delete(key); } },
  };
  const categoryHolds = new Map();
  env.EVENT_INVENTORY = {
    idFromName(name) { assert.equal(name, 'viramayak-2026'); return name; },
    get() { return { async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path.startsWith('/category-')) {
        assert.ok(request.headers.get('X-Vir-In-Internal-Signature'), 'category inventory calls must be signed');
        assert.ok(request.headers.get('X-Vir-In-Internal-Timestamp'));
        assert.ok(request.headers.get('X-Vir-In-Internal-Nonce'));
      }
      const payload = await request.json();
      if (path === '/category-hold/release') {
        categoryHolds.delete(`${payload.ownerId}:${payload.referenceCode}`);
        return Response.json({ success: true });
      }
      if (path === '/category-hold/acquire') {
        const currentKey = `${payload.ownerId}:${payload.referenceCode}`;
        if (!payload.orderId && sqlite.prepare('SELECT id FROM orders WHERE reference_code=? AND clerk_user_id=? LIMIT 1').get(payload.referenceCode, payload.ownerId))
          return Response.json({ success: true, alreadyCommitted: true });
        for (const item of payload.items) {
          const available = Number(sqlite.prepare('SELECT available_seats FROM ticket_categories WHERE id=?').get(item.categoryId)?.available_seats || 0);
          const otherHeld = [...categoryHolds.entries()].filter(([key]) => key !== currentKey)
            .flatMap(([, hold]) => hold.items).filter(held => held.categoryId === item.categoryId)
            .reduce((sum, held) => sum + held.quantity, 0);
          if (available - otherHeld < item.quantity) return Response.json({ code: 'SOLD_OUT', error: 'Sold out' }, { status: 409 });
        }
        categoryHolds.set(currentKey, { items: payload.items });
        return Response.json({ success: true });
      }
      if (path === '/category-availability') {
        const categories = sqlite.prepare('SELECT id, name, price, total_seats, available_seats FROM ticket_categories WHERE is_active=1 ORDER BY price').all();
        return Response.json({ categories });
      }
      return Response.json({ error: 'not found' }, { status: 404 });
    } }; },
  };
  const modules = loadModules();
  const { handleStorefrontRoutes } = modules(path.join(repo, 'src/routes/storefront.ts'));
  const token = userId => [
    Buffer.from(JSON.stringify({ alg: 'RS256' })).toString('base64url'),
    Buffer.from(JSON.stringify({ sub: userId, email: 'fixture@example.invalid', iss: 'https://clerk.viramayak.live', exp: Date.now()/1000 + 600, test_bypass: true })).toString('base64url'),
    'synthetic',
  ].join('.');
  const owner = 'fixture_owner';
  const checkoutItems = [{ categoryId: 'cat_std', quantity: 1 }, { categoryId: 'cat_gen', quantity: 2 }];
  const context = request => ({ request, env, url: new URL(request.url), ctx: { waitUntil(p) { pending.push(p); } }, CORS_HEADERS: {}, jsonResponse: (data, status = 200) => Response.json(data, { status }) });
  const draftBody = { referenceCode: 'VMKDRF22', attendeeName: 'Fixture Buyer', attendeePhone: '077',
    attendeeEmail: 'entered@example.invalid', items: checkoutItems,
    amountDue: 1, clerkUserId: 'spoofed_owner', attendeeNic: 'must_not_be_saved' };
  const captureRequest = (body = draftBody, userId = owner) => new Request('https://local/api/order/checkout-draft', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token(userId), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const migration = fs.readFileSync(path.join(repo, 'migrations/0024_pos_200_category.sql'), 'utf8');
  sqlite.exec(migration);
  assert.equal(sqlite.prepare("SELECT available_seats FROM ticket_categories WHERE id='cat_pos_200'").get().available_seats, 54);
  sqlite.exec("UPDATE ticket_categories SET available_seats=53 WHERE id='cat_pos_200'");
  sqlite.exec(migration);
  assert.equal(sqlite.prepare("SELECT available_seats FROM ticket_categories WHERE id='cat_pos_200'").get().available_seats, 53, 'repeat migration must not replenish stock');
  for (const inventoryEnv of [env, { ...env, EVENT_INVENTORY: undefined }]) {
    const request = new Request('https://local/api/tickets/categories');
    const response = await handleStorefrontRoutes({ ...context(request), env: inventoryEnv });
    assert.equal(response.status, 200);
    assert.ok(!(await response.json()).categories.some(row => row.id === 'cat_pos_200'), 'both public availability paths must exclude POS allocation');
  }
  await assert.rejects(handleStorefrontRoutes(context(captureRequest({ ...draftBody, items: [{ categoryId: 'cat_pos_200', quantity: 1 }] }))), error => error.status === 400, 'online holds cannot consume POS stock');
  const capacityBeforeCapture = sqlite.prepare('SELECT sum(available_seats) AS n FROM ticket_categories').get().n;
  const unauthenticated = new Request('https://local/api/order/checkout-draft', { method: 'POST', body: JSON.stringify(draftBody) });
  assert.equal((await handleStorefrontRoutes(context(unauthenticated))).status, 401);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM checkout_drafts').get().n, 0);
  const captured = await handleStorefrontRoutes(context(captureRequest()));
  assert.equal(captured.status, 202);
  assert.equal((await captured.json()).saved, true);
  await Promise.all(pending.splice(0));
  const savedDraft = sqlite.prepare('SELECT * FROM checkout_drafts WHERE reference_code=? AND clerk_user_id=?').get(draftBody.referenceCode, owner);
  assert.equal(savedDraft.attendee_phone, '077', 'partial contact information is traceable before the form is complete');
  assert.equal(savedDraft.attendee_email, 'fixture@example.invalid', 'verified token email overrides client contact claims');
  assert.equal(savedDraft.amount_due, sqlite.prepare("SELECT sum(price * CASE id WHEN 'cat_gen' THEN 2 ELSE 1 END) AS amount FROM ticket_categories WHERE id IN ('cat_std','cat_gen')").get().amount, 'multi-category draft prices come from D1');
  assert.equal(savedDraft.clerk_user_id, owner, 'identity comes from the verified token');
  assert.equal(savedDraft.attendee_nic, undefined, 'draft capture omits identity-document data');
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM orders').get().n, 0, 'capture must never create an order');
  assert.equal(sqlite.prepare('SELECT sum(available_seats) AS n FROM ticket_categories').get().n, capacityBeforeCapture, 'capture cannot reserve inventory');
  const writesBefore = sqlite.prepare('SELECT total_changes() AS n').get().n;
  assert.equal((await (await handleStorefrontRoutes(context(captureRequest()))).json()).saved, true);
  await Promise.all(pending.splice(0));
  assert.equal(sqlite.prepare('SELECT total_changes() AS n').get().n, writesBefore, 'unchanged capture does not write');
  const changedDraft = { ...draftBody, attendeePhone: '0770000000' };
  assert.equal((await (await handleStorefrontRoutes(context(captureRequest(changedDraft)))).json()).saved, false, 'rapid changes are deferred explicitly');
  sqlite.prepare("UPDATE checkout_drafts SET updated_at=datetime('now','-3 seconds') WHERE clerk_user_id=?").run(owner);
  assert.equal((await (await handleStorefrontRoutes(context(captureRequest(changedDraft)))).json()).saved, true);
  const multiDraft = { ...draftBody, items: [{ categoryId: 'cat_std', quantity: 1 }, { categoryId: 'cat_gen', quantity: 2 }] };
  assert.equal((await (await handleStorefrontRoutes(context(captureRequest(multiDraft, 'fixture_other')))).json()).saved, true);
  const multiSaved = sqlite.prepare("SELECT quantity, amount_due, items_json FROM checkout_drafts WHERE clerk_user_id='fixture_other'").get();
  assert.equal(multiSaved.quantity, 3);
  assert.equal(multiSaved.amount_due, sqlite.prepare("SELECT sum(price * CASE id WHEN 'cat_gen' THEN 2 ELSE 1 END) AS amount FROM ticket_categories WHERE id IN ('cat_std','cat_gen')").get().amount);
  assert.equal(JSON.parse(multiSaved.items_json).length, 2, 'capture preserves every selected category');
  assert.equal(sqlite.prepare('SELECT attendee_phone FROM checkout_drafts WHERE clerk_user_id=?').get(owner).attendee_phone, '0770000000', 'reference collision cannot overwrite another account');
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM background_tasks').get().n, 0, 'capture must not dispatch order processing or receipt notifications');
  for (const invalid of [{ ...draftBody, items: [{ categoryId: 'cat_std', quantity: 11 }] }, { ...draftBody, items: [{ categoryId: 'cat_missing', quantity: 1 }] }, { ...draftBody, referenceCode: "invalid'" }]) {
    await assert.rejects(() => handleStorefrontRoutes(context(captureRequest(invalid))), error => error.status === 400);
  }
  const seedCapture = sqlite.prepare("INSERT INTO checkout_drafts(reference_code,clerk_user_id,items_json,quantity,amount_due) VALUES (?,'fixture_quota','[]',1,1000)");
  for (let i=0; i<25; i++) seedCapture.run('VMK' + '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'[i] + '2222');
  assert.equal((await (await handleStorefrontRoutes(context(captureRequest(draftBody, 'fixture_quota')))).json()).saved, false, 'owner quota bounds new drafts');
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM checkout_drafts WHERE clerk_user_id='fixture_quota'").get().n, 25);
  sqlite.prepare("UPDATE checkout_drafts SET retain_until=datetime('now','-1 second') WHERE clerk_user_id='fixture_quota'").run();
  await handleStorefrontRoutes(context(captureRequest(changedDraft)));
  await Promise.all(pending.splice(0));
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM checkout_drafts WHERE clerk_user_id='fixture_quota'").get().n, 5, 'retention deletes at most twenty expired drafts per capture');
  const createBody = { attendeeName: 'Fixture Attendee', attendeePhone: '0770000000', studentRegNo: 'TEST-STUDENT-001', items: checkoutItems, referenceCode: draftBody.referenceCode, idempotencyKey: 'synthetic_intent_123', 'cf-turnstile-response': 'synthetic' };
  const createRequest = body => new Request('https://local/api/order/create', { method: 'POST', headers: { Authorization: 'Bearer ' + token(owner), 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const categoriesBefore = Object.fromEntries(sqlite.prepare("SELECT id, available_seats FROM ticket_categories WHERE id IN ('cat_std','cat_gen')").all().map(row => [row.id, row.available_seats]));
  const createdResponse = await handleStorefrontRoutes(context(createRequest(createBody)));
  assert.equal(createdResponse.status, 200); const created = await createdResponse.json(); await Promise.all(pending.splice(0));
  assert.equal(sqlite.prepare("SELECT available_seats FROM ticket_categories WHERE id='cat_std'").get().available_seats, categoriesBefore.cat_std - 1, 'multi-category booking reserves Main Floor capacity once');
  assert.equal(sqlite.prepare("SELECT available_seats FROM ticket_categories WHERE id='cat_gen'").get().available_seats, categoriesBefore.cat_gen - 2, 'multi-category booking reserves Comfort Zone quantity exactly');
  const normalized = sqlite.prepare('SELECT category_id, seat_id, quantity FROM order_items WHERE order_id=? ORDER BY category_id').all(created.orderId);
  assert.deepEqual(normalized.map(row => [row.category_id, row.seat_id, row.quantity]), [['cat_gen', null, 2], ['cat_std', null, 1]], 'each selected category is persisted as quantity only');
  assert.equal(created.order.quantity, 3);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM seats WHERE order_id=?').get(created.orderId).n, 0, 'category-only orders do not require legacy seat links');
  assert.equal(categoryHolds.has(`${owner}:${draftBody.referenceCode}`), false, 'D1 order commit releases its temporary DO hold');
  const lateDraft = await handleStorefrontRoutes(context(captureRequest()));
  assert.equal(lateDraft.status, 202);
  assert.equal((await lateDraft.json()).held, false, 'a delayed checkout snapshot must not reserve capacity already represented in D1');
  await Promise.all(pending.splice(0));
  const replayed = await handleStorefrontRoutes(context(createRequest(createBody)));
  assert.equal(replayed.status, 200); assert.equal((await replayed.json()).orderId, created.orderId, 'lost-response replay must keep its original allocation');

  const insertDraft = sqlite.prepare(`INSERT INTO orders(id,clerk_user_id,category_id,reference_code,quantity,amount_due,status,attendee_name,attendee_phone,attendee_email,expires_at)
    VALUES (?,?,'cat_std',?,1,1000,'PENDING_UPLOAD','Fixture','0770000000','fixture@example.invalid',datetime('now',?))`);
  insertDraft.run('ord_fixture_other', 'fixture_other', 'VMKOTH22', '+10 minutes');
  insertDraft.run('ord_fixture_guest', 'guest_fixture', 'VMKGST22', '+10 minutes');
  insertDraft.run('ord_fixture_expired', owner, 'VMKEXP22', '-10 minutes');
  const list = async (suffix, userId = owner) => {
    const request = new Request('https://local/api/order/user-orders' + suffix, { headers: { Authorization: 'Bearer ' + token(userId) } });
    return (await (await handleStorefrontRoutes(context(request))).json()).orders;
  };
  assert.equal((await list('')).length, 0, 'default listing excludes unfinished checkouts');
  const drafts = await list('?includePending=1');
  assert.deepEqual(Array.from(drafts, order => order.id), [created.orderId], 'only live drafts owned by the exact verified user are recoverable');
  assert.equal(drafts[0].reference_code, created.order.reference_code);
  assert.equal(drafts[0].seats.length, 0);
  assert.equal((await list('?includePending=1', 'fixture_other')).length, 1);

  // Pin the clock to reproduce two simultaneous receipts. Each must get a
  // distinct object key; the losing CAS must remove only its own R2 object.
  const fixedNow = Date.now(); const RealDate = Date;
  class FixedDate extends RealDate { constructor(...args) { super(...(args.length ? args : [fixedNow])); } static now() { return fixedNow; } }
  const { handleStorefrontRoutes: fixedRoutes } = loadModules({ Date: FixedDate })(path.join(repo, 'src/routes/storefront.ts'));
  const keys = []; let resolvePuts; const allPuts = new Promise(resolve => { resolvePuts = resolve; });
  env.BUCKET.put = async (key, data) => { keys.push(key); objects.set(key, new Uint8Array(data)); if (keys.length===2) resolvePuts(); await allPuts; };
  let resolveFirstBatch; const firstBatch = new Promise(resolve => { resolveFirstBatch = resolve; }); let batches = 0;
  env.DB = d1Adapter(sqlite, { async batch() { batches++; if (batches > 1) await firstBatch; } });
  const upload = (marker, userId = owner) => {
    const data = new FormData(); data.set('orderId', created.orderId);
    data.set('slip', new Blob([new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,marker])], { type: 'image/png' }), 'fixture.png');
    return new Request('https://local/api/order/upload-slip', { method: 'POST', headers: { Authorization: 'Bearer ' + token(userId) }, body: data });
  };
  const first = fixedRoutes(context(upload(1))).finally(resolveFirstBatch);
  const second = fixedRoutes(context(upload(2)));
  const responses = await Promise.all([first,second]); await Promise.all(pending.splice(0));
  assert.deepEqual(responses.map(response => response.status), [200,409]);
  assert.equal(new Set(keys).size, 2, 'same-millisecond receipts must have unique object keys');
  assert.equal(objects.size, 1);
  const savedKey = sqlite.prepare('SELECT slip_r2_key FROM orders WHERE id=?').get(created.orderId).slip_r2_key;
  assert.equal(objects.get(savedKey)[8], 1, 'losing receipt must never overwrite accepted evidence');
  assert.equal(sqlite.prepare('SELECT version FROM orders WHERE id=?').get(created.orderId).version, 1);
  assert.equal((await fixedRoutes(context(upload(3, 'fixture_other')))).status, 404, 'other accounts cannot upload a recovered draft');
  assert.equal(keys.length, 2);
  // A lost response after the atomic batch committed is a true accepted upload.
  // Retain its evidence and reuse its outbox event rather than returning a false
  // conflict or deleting the image merely because the commit response failed.
  let responseLost = false;
  env.DB = d1Adapter(sqlite, { async afterCommit() { responseLost = true; throw new Error('Synthetic lost D1 commit response'); } });
  env.BUCKET.put = async (key, data) => { objects.set(key, new Uint8Array(data)); };
  const recovered = await fixedRoutes(context(upload(4)));
  assert.equal(recovered.status, 200);
  const recoveredBody = await recovered.json();
  await Promise.all(pending.splice(0));
  assert.equal(responseLost, true);
  assert.equal(objects.get(recoveredBody.slipKey)[8], 4);
  const afterRetry = sqlite.prepare('SELECT slip_r2_key,previous_slip_r2_key,version,verification_attempt FROM orders WHERE id=?').get(created.orderId);
  assert.equal(afterRetry.slip_r2_key, recoveredBody.slipKey);
  assert.equal(afterRetry.previous_slip_r2_key, savedKey);
  assert.equal(afterRetry.version, 2);
  assert.equal(afterRetry.verification_attempt, 2);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM background_tasks WHERE order_id=? AND message LIKE '%SLIP_UPLOADED%'").get(created.orderId).n, 2, 'an ambiguous response must not duplicate its committed outbox event');
  assert.equal(objects.get(savedKey)[8], 1, 'retry retains the previous accepted receipt');
  env.DB = d1Adapter(sqlite);
  sqlite.prepare(`UPDATE orders SET status='REJECTED_GRACE', version=version+1,
    expires_at=datetime('now','-1 hour'), rejection_grace_until=datetime('now','+1 hour') WHERE id=?`).run(created.orderId);
  const corrected = await fixedRoutes(context(upload(5)));
  assert.equal(corrected.status, 200, 'a live grace period allows a replacement after checkout expiry');
  await Promise.all(pending.splice(0));
  const correction = sqlite.prepare('SELECT status,verification_attempt,previous_slip_r2_key FROM orders WHERE id=?').get(created.orderId);
  assert.equal(correction.status, 'UNDER_REVIEW');
  assert.equal(correction.verification_attempt, 3);
  assert.equal(correction.previous_slip_r2_key, recoveredBody.slipKey);
  sqlite.prepare("UPDATE orders SET status='REJECTED_GRACE', rejection_grace_until=datetime('now','-1 minute') WHERE id=?").run(created.orderId);
  const objectCount = objects.size;
  assert.equal((await fixedRoutes(context(upload(6)))).status, 409);
  assert.equal(objects.size, objectCount, 'an elapsed grace period must not write a new receipt');
  sqlite.close();
  console.log('Booking regressions passed: private pre-submission capture, server pricing, owner isolation, bounded writes/retention, unchanged order and inventory flow, idempotent replay, receipt isolation and uncertain commit recovery.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
