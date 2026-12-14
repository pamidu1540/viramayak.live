// SPDX-License-Identifier: MPL-2.0
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const { DatabaseSync } = require('node:sqlite');
require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  module._compile(outputText, filename);
};
const { handlePosRoutes } = require('../src/routes/pos.ts');
const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE orders (id TEXT PRIMARY KEY, reference_code TEXT, attendee_name TEXT, attendee_phone TEXT,
  amount_due REAL, seat_numbers_json TEXT, items_json TEXT, quantity INTEGER, bank_tx_ref TEXT,
  created_at TEXT, updated_at TEXT, status TEXT, clerk_user_id TEXT, reviewed_by TEXT);
  CREATE TABLE audit_logs (action TEXT, target_order_id TEXT, details TEXT, actor_clerk_id TEXT);
  CREATE TABLE order_revocations (order_id TEXT, created_at TEXT);`);
const insert = db.prepare('INSERT INTO orders VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
for (let i = 0; i < 28; i++) insert.run('recent-' + i, 'DEMO' + i, 'Fixture', '', 200, '[]', '[]', 1,
  'POS_CASH', '2026-11-05 12:' + String(i).padStart(2, '0') + ':00', '2026-11-05', 'APPROVED', 'pos_box_office', 'staff');
insert.run('historical', 'DEMOREVOKED', 'Fixture', '', 200, '[]', '[]', 1, 'POS_CASH',
  '2026-10-01 12:00:00', '2026-10-02 12:00:00', 'REVOKED', 'pos_box_office', 'staff');
insert.run('online-revoked', 'ONLINE', 'Fixture', '', 200, '[]', '[]', 1, '',
  '2026-10-01 12:00:00', '2026-10-02 12:00:00', 'REVOKED', 'customer', 'verifier');
let queries = 0;
const DB = { prepare(sql) {
  queries++;
  let params = [];
  const statement = { bind(...values) { params = values; return statement; }, async all() { return { results: db.prepare(sql).all(...params) }; } };
  return statement;
} };
async function request(view, unlocked = true) {
  const req = new Request('https://pos.example/api/pos/activity' + (view ? '?view=' + encodeURIComponent(view) : ''));
  return handlePosRoutes({ request: req, url: new URL(req.url), env: { DB }, isFullyUnlocked: unlocked,
    adminJsonResponse: (body, status = 200) => Response.json(body, { status }) });
}
async function main() {
  let response = await request();
  let data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.activities.length, 25);
  assert.ok(data.activities.every(row => row.status === 'APPROVED'));
  response = await request('revoked'); data = await response.json();
  assert.equal(data.activities.length, 1, 'older revoked sale must be discoverable beyond the last 25 sales');
  assert.equal(data.activities[0].referenceCode, 'DEMOREVOKED');
  assert.equal(data.activities[0].eventType, 'SALE', 'missing audit event must not hide a revoked order');
  db.exec(`INSERT INTO audit_logs VALUES ('ORDER_REVOKED','historical','{"reason":"Fixture reason"}','staff');
    INSERT INTO order_revocations VALUES ('historical','2026-10-02 12:00:00');`);
  data = await (await request('revoked')).json();
  assert.equal(data.activities.length, 2);
  assert.equal(data.activities[0].eventType, 'ORDER_REVOKED');
  assert.ok(data.activities.every(row => row.referenceCode !== 'ONLINE'), 'POS scope must remain unchanged');
  const before = queries;
  assert.equal((await request('revoked', false)).status, 401);
  assert.equal(queries, before, 'locked station must not query activity');
  db.close();
  console.log('POS activity passed: bounded recent feed, historical revoked-only lookup, absent audit rows, event ordering and station authorization.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
