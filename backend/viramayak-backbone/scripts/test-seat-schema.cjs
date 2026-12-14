// SPDX-License-Identifier: MPL-2.0
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { prepare, COLUMNS, MIGRATION } = require("./prepare-seat-schema.cjs");

const directory = path.resolve(__dirname, "../migrations");
const migrations = fs
  .readdirSync(directory)
  .filter((name) => name.endsWith(".sql"))
  .sort();
function database(before0017 = false) {
  const db = new DatabaseSync(":memory:", { enableDoubleQuotedStringLiterals: true });
  db.exec(
    "PRAGMA foreign_keys = ON; CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  );
  for (const name of migrations) {
    if (before0017 && name === MIGRATION) break;
    db.exec(fs.readFileSync(path.join(directory, name), "utf8"));
    db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(name);
  }
  return db;
}
const executor = (db) => async (sql) => db.prepare(sql).all();

(async () => {
  const fresh = database();
  for (const { table, column } of COLUMNS)
    assert(
      fresh
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .some((row) => row.name === column),
    );
  assert.deepEqual(await prepare(executor(fresh), true), { applied: true, plan: [] });
  assert.equal(fresh.prepare("PRAGMA foreign_key_check").all().length, 0);
  fresh.close();

  for (const existing of [0, 1, 2]) {
    const db = database(true);
    db.exec(
      "INSERT INTO orders (id, clerk_user_id, category_id, reference_code, quantity, amount_due, status, attendee_name, attendee_phone, expires_at) VALUES ('ord_fixture','owner','cat_std','VMKTEST',1,1000,'APPROVED','Test','0000000000','2030-01-01')",
    );
    for (const { table, column } of COLUMNS.slice(0, existing))
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
    if (existing > 0)
      db.exec("UPDATE orders SET seat_numbers_json = '[\"A1\"]' WHERE id = 'ord_fixture'");
    const execute = executor(db);
    const preview = await prepare(execute);
    assert.equal(preview.applied, false);
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM d1_migrations WHERE name = ?").get(MIGRATION).n,
      0,
    );
    await prepare(execute, true);
    await prepare(execute, true);
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM d1_migrations WHERE name = ?").get(MIGRATION).n,
      1,
    );
    assert.equal(
      db.prepare("SELECT amount_due FROM orders WHERE id = 'ord_fixture'").get().amount_due,
      1000,
    );
    if (existing > 0)
      assert.equal(
        db.prepare("SELECT seat_numbers_json FROM orders WHERE id = 'ord_fixture'").get()
          .seat_numbers_json,
        '["A1"]',
      );
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
    db.close();
  }

  const interrupted = database(true);
  let fail = true;
  const execute = async (sql) => {
    if (fail && sql.startsWith("ALTER TABLE issued_tickets")) {
      fail = false;
      throw new Error("simulated interruption");
    }
    return executor(interrupted)(sql);
  };
  await assert.rejects(prepare(execute, true), /simulated interruption/);
  assert.equal(
    interrupted.prepare("SELECT count(*) AS n FROM d1_migrations WHERE name = ?").get(MIGRATION).n,
    0,
  );
  await prepare(execute, true);
  interrupted.close();
  console.log(
    "Seat schema: fresh, missing, partial, existing, repeat and interrupted preparations passed.",
  );
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
