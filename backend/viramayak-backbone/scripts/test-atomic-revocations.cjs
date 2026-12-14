// SPDX-License-Identifier: MPL-2.0
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function verifyGeneratedRevocations(sql) {
  function database(status = "APPROVED", fullyAvailable = false) {
    const db = new DatabaseSync(":memory:");
    db.exec(`
    CREATE TABLE orders (id TEXT PRIMARY KEY, reference_code TEXT, status TEXT NOT NULL, version INTEGER NOT NULL,
      quantity INTEGER, rejection_reason TEXT, expiry_claim_token TEXT, reviewed_by TEXT, verified_at TEXT,
      locked_by_verifier_id TEXT, locked_by_verifier_name TEXT, locked_at TEXT, lock_expires_at TEXT,
      rejection_grace_until TEXT, updated_at TEXT);
    CREATE TABLE ticket_categories (id TEXT PRIMARY KEY, available_seats INTEGER NOT NULL, total_seats INTEGER NOT NULL);
    CREATE TABLE seats (id TEXT PRIMARY KEY, order_id TEXT, status TEXT, held_by_token TEXT, held_until TEXT);
    CREATE TABLE issued_tickets (id TEXT PRIMARY KEY, order_id TEXT);
    CREATE TABLE expired_inventory_releases (order_id TEXT NOT NULL, category_id TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity>0), released INTEGER NOT NULL CHECK(released IN(0,1)), PRIMARY KEY(order_id,category_id));
    CREATE TABLE audit_logs (actor_clerk_id TEXT NOT NULL, action TEXT, target_order_id TEXT, details TEXT);
    CREATE TABLE dr_sync_logs (event_type TEXT, order_id TEXT, payload TEXT NOT NULL, status TEXT);
    CREATE TABLE order_items (order_id TEXT, category_id TEXT, quantity INTEGER NOT NULL);
  `);
    db.exec(
      fs.readFileSync(
        path.resolve(__dirname, "../migrations/0018_atomic_order_revocations.sql"),
        "utf8",
      ),
    );
    db.prepare(
      "INSERT INTO orders(id,reference_code,status,version,quantity,reviewed_by,verified_at) VALUES ('order-test','VMKTEST2',?,7,3,'original-reviewer','2026-10-01 10:00:00')",
    ).run(status);
    db.prepare("INSERT INTO ticket_categories VALUES(?,?,?)").run(
      "cat_std",
      fullyAvailable ? 10 : 8,
      10,
    );
    db.prepare("INSERT INTO ticket_categories VALUES(?,?,?)").run(
      "cat_prem",
      fullyAvailable ? 5 : 4,
      5,
    );
    db.exec("INSERT INTO order_items VALUES('order-test','cat_std',2),('order-test','cat_prem',1)");
    for (let index = 0; index < 3; index++) {
      db.prepare("INSERT INTO seats(id,order_id,status) VALUES(?,'order-test','BOOKED')").run(
        `seat-${index}`,
      );
      db.prepare("INSERT INTO issued_tickets(id,order_id) VALUES(?,'order-test')").run(
        `ticket-${index}`,
      );
    }
    return db;
  }
  function execute(db, statement) {
    // Deliberately no explicit transaction: the request and all trigger effects
    // must roll back as one SQLite statement, including on late failures.
    db.exec(statement);
  }
  const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  const stocks = (db) =>
    db
      .prepare("SELECT id,available_seats FROM ticket_categories ORDER BY id")
      .all()
      .map((row) => [row.id, row.available_seats]);
  const before = (db) =>
    JSON.stringify({
      order: db.prepare("SELECT * FROM orders").all(),
      stocks: stocks(db),
      seats: db.prepare("SELECT * FROM seats").all(),
      tickets: count(db, "issued_tickets"),
      releases: db.prepare("SELECT * FROM expired_inventory_releases").all(),
      audit: count(db, "audit_logs"),
      requests: count(db, "order_revocations"),
    });

  const approved = database();
  execute(approved, sql[0]);
  assert.deepEqual(stocks(approved), [
    ["cat_prem", 5],
    ["cat_std", 10],
  ]);
  const order = approved.prepare("SELECT * FROM orders").get();
  assert.equal(order.status, "REVOKED");
  assert.equal(order.version, 8);
  assert.equal(order.reviewed_by, "original-reviewer");
  assert.equal(order.verified_at, "2026-10-01 10:00:00");
  assert.equal(order.rejection_reason, "REVOKED: Synthetic test's reason");
  assert.equal(count(approved, "issued_tickets"), 0);
  assert.equal(
    approved
      .prepare("SELECT COUNT(*) AS n FROM seats WHERE status='AVAILABLE' AND order_id IS NULL")
      .get().n,
    3,
  );
  assert.equal(
    approved.prepare("SELECT SUM(released) AS n FROM expired_inventory_releases").get().n,
    2,
  );
  const committed = before(approved);
  assert.throws(
    () => execute(approved, sql[0]),
    /UNIQUE constraint failed|Revocation order changed/,
  );
  assert.equal(
    before(approved),
    committed,
    "concurrent duplicate must roll back without another credit",
  );
  assert.throws(
    () => execute(approved, sql[1]),
    /UNIQUE constraint failed|Revocation order changed/,
  );
  assert.equal(before(approved), committed, "already revoked must not restock");

  for (const [index, status] of [
    [2, "EXPIRED"],
    [3, "REJECTED"],
    [4, "CANCELLED"],
  ]) {
    const db = database(status, true);
    execute(db, sql[index]);
    assert.deepEqual(stocks(db), [
      ["cat_prem", 5],
      ["cat_std", 10],
    ]);
    assert.equal(count(db, "expired_inventory_releases"), 0);
  }
  const released = database();
  released.exec(
    "UPDATE ticket_categories SET available_seats=10 WHERE id='cat_std'; INSERT INTO expired_inventory_releases VALUES('order-test','cat_std',2,1)",
  );
  execute(released, sql[0]);
  assert.deepEqual(stocks(released), [
    ["cat_prem", 5],
    ["cat_std", 10],
  ]);

  const partial = database();
  partial.exec(
    "CREATE TRIGGER reject_final_log BEFORE INSERT ON dr_sync_logs BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;",
  );
  const untouched = before(partial);
  assert.throws(() => execute(partial, sql[0]), /synthetic failure/);
  assert.equal(
    before(partial),
    untouched,
    "late failure must roll back claim, credits, ledger and ticket clearing",
  );
  partial.exec("DROP TRIGGER reject_final_log");
  execute(partial, sql[0]);
  assert.deepEqual(stocks(partial), [
    ["cat_prem", 5],
    ["cat_std", 10],
  ]);

  const concurrent = database("UNDER_REVIEW");
  concurrent.exec("UPDATE orders SET version=8,status='APPROVED'");
  const reviewed = before(concurrent);
  assert.throws(() => execute(concurrent, sql[5]), /Revocation order changed/);
  assert.equal(
    before(concurrent),
    reviewed,
    "stale revoker must not change a concurrent reviewer decision",
  );

  const expired = database("PENDING_UPLOAD");
  expired.exec(
    "UPDATE orders SET version=8,status='EXPIRED'; UPDATE ticket_categories SET available_seats=total_seats; INSERT INTO expired_inventory_releases VALUES('order-test','cat_std',2,1),('order-test','cat_prem',1,1); UPDATE seats SET status='AVAILABLE',order_id=NULL; DELETE FROM issued_tickets;",
  );
  const expiredState = before(expired);
  assert.throws(() => execute(expired, sql[6]), /Revocation order changed/);
  assert.equal(
    before(expired),
    expiredState,
    "expiry/revoker race must not add a second category credit",
  );

  const missingCategory = database();
  missingCategory.exec("DELETE FROM ticket_categories WHERE id='cat_prem'");
  const original = before(missingCategory);
  assert.throws(() => execute(missingCategory, sql[0]), /Invalid revocation inventory/);
  assert.equal(before(missingCategory), original, "missing restock category must abort all writes");

  const capacity = database("APPROVED", true);
  const capacityBefore = before(capacity);
  assert.throws(() => execute(capacity, sql[0]), /exceeds capacity/);
  assert.equal(before(capacity), capacityBefore);

  const repairSql = fs.readFileSync(
    path.resolve(__dirname, "./repair-legacy-revoked-inventory.sql"),
    "utf8",
  );
  const legacy = database("REVOKED");
  legacy.exec("DELETE FROM seats; DELETE FROM issued_tickets");
  const historicalOrder = JSON.stringify(legacy.prepare("SELECT * FROM orders").get());
  execute(legacy, repairSql);
  assert.deepEqual(stocks(legacy), [
    ["cat_prem", 5],
    ["cat_std", 10],
  ]);
  assert.equal(JSON.stringify(legacy.prepare("SELECT * FROM orders").get()), historicalOrder);
  const repaired = before(legacy);
  execute(legacy, repairSql);
  assert.equal(before(legacy), repaired, "repeat repair cannot credit twice");

  const neverApproved = database("REVOKED");
  neverApproved.exec(
    "DELETE FROM seats; DELETE FROM issued_tickets; UPDATE orders SET verified_at=NULL",
  );
  const unpaidBefore = before(neverApproved);
  execute(neverApproved, repairSql);
  assert.equal(before(neverApproved), unpaidBefore);

  const repairFailure = database("REVOKED");
  repairFailure.exec(
    "DELETE FROM seats; DELETE FROM issued_tickets; CREATE TRIGGER reject_repair BEFORE INSERT ON dr_sync_logs BEGIN SELECT RAISE(ABORT,'synthetic repair failure'); END",
  );
  const repairBefore = before(repairFailure);
  assert.throws(() => execute(repairFailure, repairSql), /synthetic repair failure/);
  assert.equal(before(repairFailure), repairBefore);
  console.log(
    "Revocation single-statement regressions passed: mixed categories, duplicates, released/closed orders, CAS conflicts, implicit rollback/retry, capacity guards, reviewer preservation, acknowledgement and idempotent legacy repair.",
  );
}
module.exports = { verifyGeneratedRevocations };
if (require.main === module) {
  const statuses = [
    "APPROVED",
    "REVOKED",
    "EXPIRED",
    "REJECTED",
    "CANCELLED",
    "UNDER_REVIEW",
    "PENDING_UPLOAD",
  ];
  const sql = statuses.map(
    (status) =>
      `INSERT INTO order_revocations (order_id, expected_status, expected_version, reason, operator, claim_token) VALUES ('order-test','${status}',7,'Synthetic test''s reason','test-operator','revoke-test-claim');`,
  );
  verifyGeneratedRevocations(sql);
}
