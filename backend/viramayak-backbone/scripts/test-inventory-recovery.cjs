// SPDX-License-Identifier: MPL-2.0
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { DatabaseSync } = require('node:sqlite');

async function main() {
  const source = fs.readFileSync(path.join(__dirname, '../src/durable-objects/event-inventory-do.ts'), 'utf8');
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { module, exports: module.exports, console, Date, URL, Response, require: () => ({ reportErrorToHoneybadger() {} }) });
  const local = new DatabaseSync(':memory:');
  const central = new DatabaseSync(':memory:');
  central.exec(`CREATE TABLE orders (id TEXT PRIMARY KEY, status TEXT, expires_at TEXT);
    CREATE TABLE seats (id TEXT PRIMARY KEY, category_id TEXT, section_name TEXT, row_label TEXT,
      seat_number INTEGER, display_label TEXT, status TEXT, order_id TEXT, held_by_token TEXT, held_until TEXT);`);
  const now = Date.now();
  const oldTime = new Date(now - 60_000).toISOString();
  central.prepare('INSERT INTO orders VALUES (?, ?, ?)').run('review', 'UNDER_REVIEW', oldTime);
  central.prepare('INSERT INTO orders VALUES (?, ?, ?)').run('grace', 'REJECTED_GRACE', oldTime);
  const insert = central.prepare("INSERT INTO seats VALUES (?, 'cat_std', 'S', 'A', 1, ?, 'HELD', ?, 'hold', ?)");
  insert.run('review-seat', 'review-seat', 'review', null);
  insert.run('grace-seat', 'grace-seat', 'grace', oldTime);
  const pending = [];
  let alarm;
  let largestBind = 0;
  let failMirrors = false;
  let centralReads = 0;
  const DB = { prepare(sql) {
    let args = [];
    return {
      bind(...values) { args = values; largestBind = Math.max(largestBind, args.length); return this; },
      async all() { centralReads++; return { results: central.prepare(sql).all(...args) }; },
      async first() { return central.prepare(sql).get(...args) || null; },
      async run() {
        if (failMirrors && sql.includes("SET status = 'HELD'")) throw new Error('Synthetic mirror outage');
        return central.prepare(sql).run(...args);
      },
    };
  } };
  const state = {
    storage: {
      sql: { exec(sql, ...args) { return local.prepare(sql).all(...args); } },
      async setAlarm(value) { alarm = value; },
      async deleteAlarm() { alarm = null; },
    },
    waitUntil(p) { pending.push(p); },
  };
  const inventory = new module.exports.EventInventoryDO(state, { DB });
  await inventory.ensureInitialized();
  assert.equal(local.prepare("SELECT status FROM seats WHERE seat_id = 'review-seat'").get().status, 'PENDING');
  assert.equal(local.prepare("SELECT status FROM seats WHERE seat_id = 'grace-seat'").get().status, 'PENDING');

  // An old DO hold can survive D1 cleanup; only a closed or missing order with
  // an available D1 seat may be released.
  central.prepare("INSERT INTO seats VALUES (?, 'cat_std', 'S', 'A', 1, ?, 'AVAILABLE', NULL, NULL, NULL)")
    .run('stale-seat', 'stale-seat');
  local.prepare("INSERT INTO seats (seat_id,status,order_id,updated_at,sync_status) VALUES (?, 'PENDING', ?, ?, 'synced')")
    .run('stale-seat', 'removed-order', now);
  await inventory.reconcilePendingSeats();
  assert.equal(local.prepare("SELECT status FROM seats WHERE seat_id='stale-seat'").get().status, 'AVAILABLE');
  assert.equal(local.prepare("SELECT status FROM seats WHERE seat_id='review-seat'").get().status, 'PENDING');

  // A failed or delayed D1 mirror cannot invalidate an unexpired authoritative
  // DO lease, including the POS lease before its order transaction commits.
  const availableInsert = central.prepare("INSERT INTO seats VALUES (?, 'cat_std', 'S', 'A', 1, ?, 'AVAILABLE', NULL, NULL, NULL)");
  const liveInsert = local.prepare("INSERT INTO seats (seat_id,status,user_id,order_id,expires_at,updated_at,sync_status) VALUES (?, 'LOCKED', ?, ?, ?, ?, 'pending')");
  availableInsert.run('live-hold', 'live-hold');
  liveInsert.run('live-hold', 'holder', null, now + 900_000, now);
  availableInsert.run('live-pos', 'live-pos');
  liveInsert.run('live-pos', 'pos:ord_pos_test', 'ord_pos_test', now + 120_000, now);
  failMirrors = true;
  await inventory.flushSeatMirrors();
  await inventory.reconcilePendingSeats(true);
  for (const id of ['live-hold', 'live-pos']) {
    const seat = local.prepare('SELECT status,sync_status FROM seats WHERE seat_id=?').get(id);
    assert.equal(seat.status, 'LOCKED', 'resync must preserve an unexpired local lease');
    assert.equal(seat.sync_status, 'pending', 'failed mirror intent must survive resync');
  }
  failMirrors = false;
  await inventory.flushSeatMirrors();
  assert.equal(central.prepare("SELECT status FROM seats WHERE id='live-hold'").get().status, 'HELD', 'retry must persist the preserved standalone hold');
  assert.equal(local.prepare("SELECT sync_status FROM seats WHERE seat_id='live-hold'").get().sync_status, 'synced');

  central.prepare('INSERT INTO orders VALUES (?, ?, ?)').run('revoked-order', 'REVOKED', oldTime);
  availableInsert.run('revoked-seat', 'revoked-seat');
  local.prepare("INSERT INTO seats (seat_id,status,order_id,updated_at,sync_status) VALUES (?, 'ISSUED', ?, ?, 'synced')")
    .run('revoked-seat', 'revoked-order', now);
  await inventory.reconcilePendingSeats(true);
  assert.equal(local.prepare("SELECT status FROM seats WHERE seat_id='revoked-seat'").get().status, 'AVAILABLE', 'revoked orders release their DO allocation');
  const releaseRequest = () => new Request('https://inventory/reject', { method: 'POST', body: JSON.stringify({ orderId: 'revoked-order' }) });
  assert.equal((await inventory.fetch(releaseRequest())).status, 200);
  assert.equal((await inventory.fetch(releaseRequest())).status, 200, 'revocation release must be idempotent');
  const readsBeforeRefresh = centralReads;
  assert.equal((await inventory.fetch(new Request('https://inventory/resync-from-d1', { method: 'POST' }))).status, 200);
  assert.equal(centralReads, readsBeforeRefresh, 'public resync must share the ledger maintenance throttle');
  const relock = await inventory.fetch(new Request('https://inventory/lock', { method: 'POST', body: JSON.stringify({ seatIds: ['revoked-seat'], holdToken: 'new-holder' }) }));
  assert.equal(relock.status, 200, 'revoked inventory must be sellable again');
  await inventory.reconcilePendingSeats(true);
  assert.equal((await inventory.fetch(releaseRequest())).status, 200);
  assert.equal(local.prepare("SELECT status FROM seats WHERE seat_id='revoked-seat'").get().status, 'LOCKED', 'retrying the previous revocation must preserve a new owner lease');

  const localInsert = local.prepare("INSERT INTO seats (seat_id,status,expires_at,updated_at,sync_status) VALUES (?, 'LOCKED', ?, ?, 'synced')");
  localInsert.run('linked-upload', now - 1000, now);
  local.prepare("UPDATE seats SET order_id='pending-order' WHERE seat_id='linked-upload'").run();
  for (let i = 0; i < 180; i++) {
    const id = `expired-${i}`;
    localInsert.run(id, now - 1000, now);
    insert.run(id, id, null, i === 0 ? new Date(now + 120_000).toISOString() : oldTime);
  }
  await inventory.sweepExpiredLocks();
  assert.equal(local.prepare("SELECT status FROM seats WHERE seat_id='linked-upload'").get().status, 'LOCKED', 'linked orders are reclaimed by the order sweeper');
  await Promise.all(pending);
  assert.ok(largestBind <= 100, 'alarm cleanup must fit D1 bound parameter limits');
  assert.equal(central.prepare("SELECT status FROM seats WHERE id='expired-0'").get().status, 'HELD', 'delayed cleanup must preserve a newer hold');
  assert.equal(central.prepare("SELECT COUNT(*) AS n FROM seats WHERE status='AVAILABLE' AND id LIKE 'expired-%'").get().n, 179);
  local.prepare("UPDATE seats SET sync_status='failed' WHERE seat_id='review-seat'").run();
  localInsert.run('next-expiry', now + 5000, now);
  await inventory.scheduleNextAlarm();
  assert.ok(alarm <= now + 5200, 'retry alarm must not postpone earlier seat expiry');
  local.prepare("UPDATE seats SET status='AVAILABLE' WHERE seat_id='next-expiry'").run();
  await inventory.scheduleNextAlarm();
  assert.ok(alarm > now && alarm < Date.now() + 61_000, 'failed sync needs a retry even with no held seats');
  // Old geometry labels must never reset persisted reservation state on restart.
  // D1 has not received this lease yet, so re-seeding would lose its ownership.
  availableInsert.run('legacy-label-hold', 'legacy-label-hold');
  local.prepare(`INSERT INTO seats
    (seat_id,section_name,row_label,status,user_id,expires_at,updated_at,sync_status)
    VALUES ('legacy-label-hold','Left Wing A','R1','LOCKED','retained-holder',?,?,'pending')`)
    .run(Date.now() + 900_000, now);
  const restarted = new module.exports.EventInventoryDO(state, { DB });
  await restarted.ensureInitialized();
  const retained = local.prepare("SELECT status,user_id,sync_status FROM seats WHERE seat_id='legacy-label-hold'").get();
  assert.equal(retained.status, 'LOCKED');
  assert.equal(retained.user_id, 'retained-holder');
  assert.equal(retained.sync_status, 'pending', 'restart must retain the durable mirror intent');
  // Available local records must not hide a newer central booking or standalone lease.
  availableInsert.run('central-sale', 'central-sale');
  central.prepare('INSERT INTO orders VALUES (?, ?, ?)').run('approved-central', 'APPROVED', oldTime);
  central.prepare("UPDATE seats SET status='BOOKED',order_id='approved-central' WHERE id='central-sale'").run();
  local.prepare("INSERT INTO seats (seat_id,status,updated_at,sync_status) VALUES ('central-sale','AVAILABLE',?,'synced')").run(now);
  const tryLock = (id) => restarted.fetch(new Request('https://inventory/lock', { method:'POST', body:JSON.stringify({seatIds:[id],holdToken:'new-holder'}) }));
  assert.equal((await tryLock('central-sale')).status,409,'a central sale cannot be relocked through a stale available row');
  await restarted.flushSeatMirrors();
  assert.equal(central.prepare("SELECT status FROM seats WHERE id='expired-0'").get().status,'HELD','durable release retries cannot clear a newer hold');
  assert.equal((await tryLock('expired-0')).status,409,'targeted validation must adopt a newer central standalone hold');
  const originalPrepare = DB.prepare;
  DB.prepare = () => ({bind(){return this;},async all(){throw new Error('Synthetic reconciliation outage');}});
  await assert.rejects(tryLock('legacy-label-hold'),/reconciliation outage/,'failed reconciliation cannot grant a lease');
  await restarted.alarm();
  assert.ok(alarm > Date.now() && alarm < Date.now()+61_000,'failed alarm retains a durable retry');
  DB.prepare=originalPrepare;
  await Promise.all(pending);
  local.prepare("UPDATE seats SET status='AVAILABLE',order_id=NULL,user_id=NULL,expires_at=NULL,sync_status='synced'").run();
  await restarted.scheduleNextAlarm();
  assert.equal(alarm,null,'idle inventory clears the remaining alarm');
  central.close(); local.close();
  console.log('Inventory recovery checks passed: live dirty/POS leases, revoked releases, grace/review holds, stale pending cleanup, D1 limits and alarm ordering.');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
