// SPDX-License-Identifier: MPL-2.0
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function adapter(db) {
  return {
    withSession() {
      return this;
    },
    prepare(sql) {
      let values = [];
      return {
        bind(...args) {
          values = args;
          return this;
        },
        async first() {
          return db.prepare(sql).get(...values);
        },
        async run() {
          db.prepare(sql).run(...values);
          return { success: true };
        },
        execute() {
          return { success: true, results: db.prepare(sql).all(...values) };
        },
      };
    },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const result = statements.map((statement) => statement.execute());
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

async function main() {
  const { SUMMARY_SQL, collectSummary } = await import("./worker/summary.mjs");
  assert.doesNotMatch(SUMMARY_SQL, /(?:FROM|JOIN)\s+(?:seats|dr_sync_logs|audit_logs|background_tasks)\b/i,
    "Sales must come from the order/ticket ledger, not map state or activity logs");
  const { handleReportRequest } = await import("./worker/access.mjs");
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE ticket_categories (id TEXT, name TEXT, total_seats INTEGER, available_seats INTEGER NOT NULL, is_active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE orders (id TEXT PRIMARY KEY, quantity INTEGER, amount_due REAL, status TEXT, verified_at TEXT, updated_at TEXT, created_at TEXT, reviewed_by TEXT, clerk_user_id TEXT, bank_tx_ref TEXT, slip_r2_key TEXT);
    CREATE TABLE issued_tickets (order_id TEXT, category_id TEXT, unit_price REAL);
    CREATE TABLE order_items (order_id TEXT, category_id TEXT, quantity INTEGER);
    CREATE TABLE verifier_pin_attempts (ip_key TEXT PRIMARY KEY, attempt_count INTEGER NOT NULL, window_started_at TEXT NOT NULL, locked_until TEXT, updated_at TEXT NOT NULL);`);
  for (const [id, label] of [
    ["cat_std", "Standard"],
    ["cat_gen", "General"],
    ["cat_prem", "Premium"],
    ["cat_vip", "VIP"],
  ]) {
    db.prepare("INSERT INTO ticket_categories (id,name,total_seats,available_seats) VALUES (?, ?, 10, 10)").run(id, label);
  }
  const today = new Date(Date.now() - 60000).toISOString().slice(0, 19).replace("T", " ");
  const yesterday = new Date(Date.now() - 86400000 - 60000)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
  function sale(id, amount, channel, date) {
    db.prepare("INSERT INTO orders VALUES (?,1,?,'APPROVED',?,?,?,'test@example.test',?,?,?)").run(
      id,
      amount,
      date,
      date,
      yesterday,
      channel === "Online" ? "test_owner" : "pos_box_office",
      channel === "Online" ? null : channel,
      channel === "Online" ? "synthetic/receipt" : null,
    );
    db.prepare("INSERT INTO issued_tickets VALUES (?, 'cat_std', ?)").run(id, amount);
    db.prepare("INSERT INTO order_items VALUES (?, 'cat_std', 1)").run(id);
  }
  sale("ord_online", 3000, "Online", yesterday);
  sale("ord_cash", 7000, "POS_CASH", today);
  sale("ord_card", 11000, "POS_CARD", today);
  db.exec("UPDATE ticket_categories SET available_seats = 7 WHERE id = 'cat_std'");
  const database = adapter(db);
  let mainFloorHold = 0;
  const inventory = {
    async fetch(url) {
      assert.equal(new URL(url).pathname, "/categories");
      const categories = db.prepare("SELECT id, total_seats, available_seats FROM ticket_categories WHERE is_active=1").all();
      for (const category of categories) if (category.id === "cat_std") category.available_seats -= mainFloorHold;
      return Response.json({ categories });
    },
  };
  const env = { DB: database, INVENTORY: inventory };
  let summary = await collectSummary(env);
  assert.doesNotMatch(JSON.stringify(summary), /test@example\.test/, "Unmapped staff emails must stay private");
  const labelled = await collectSummary({ ...env, PORTAL_STAFF_MAP: JSON.stringify({ "test@example.test": "Test operator" }) });
  assert.match(JSON.stringify(labelled), /Test operator/, "Private staff labels remain supported");
  assert.equal(summary.inventory.capacity, 40);
  assert.equal(summary.inventory.remainingSeats, 37);
  mainFloorHold = 7;
  const held = await collectSummary(env);
  assert.equal(held.inventory.categories.find(row => row.id === "cat_std").remainingSeats, 0);
  assert.deepEqual(held.days, summary.days, "checkout holds must not change sales");
  mainFloorHold = 0;
  await assert.rejects(collectSummary({ DB: database, INVENTORY: { fetch: async () => new Response(null, { status: 503 }) } }), /Sales summary unavailable/);
  db.exec("UPDATE ticket_categories SET available_seats = 11 WHERE id = 'cat_std'");
  await assert.rejects(collectSummary(env), /Sales summary unavailable/);
  db.exec("UPDATE ticket_categories SET available_seats = 7 WHERE id = 'cat_std'");
  assert.equal(
    summary.days.reduce((sum, day) => sum + day.confirmedSales, 0),
    21000,
  );
  // Unrelated historical state must not change accounting totals.
  db.exec("CREATE TABLE seats (status TEXT, order_id TEXT); INSERT INTO seats VALUES ('BOOKED','unrelated'); CREATE TABLE dr_sync_logs (amount REAL); INSERT INTO dr_sync_logs VALUES (99999999)");
  assert.equal((await collectSummary(env)).days.reduce((sum, day) => sum + day.confirmedSales, 0), 21000);
  db.exec(
    "UPDATE orders SET status = 'REVOKED', updated_at = datetime('now') WHERE id = 'ord_online'",
  );
  summary = await collectSummary(env);
  assert.equal(
    summary.days.reduce((sum, day) => sum + day.confirmedSales, 0),
    18000,
  );
  assert.equal(
    summary.days.reduce((sum, day) => sum + day.approvedOrders, 0),
    2,
  );
  assert.equal(summary.days.reduce((sum, day) => sum + day.paidTickets, 0), 2,
    "Revoked passes must be excluded even when historical issued-ticket rows remain");
  assert(summary.days.every((day) => day.channels.every((channel) => channel.sales >= 0)));
  // A preapproval revocation also has no paid sale to subtract.
  db.exec("UPDATE orders SET verified_at = NULL WHERE id = 'ord_online'");
  assert.equal(
    (await collectSummary(env)).days.reduce((sum, day) => sum + day.confirmedSales, 0),
    18000,
  );
  sale("ord_comp", 0, "POS_COMPLIMENTARY", today);
  summary = await collectSummary(env);
  assert.equal(summary.schemaVersion, 2);
  assert.equal(summary.days.reduce((sum, day) => sum + day.confirmedSales, 0), 18000, "complimentary orders have zero income");
  assert.equal(summary.days.reduce((sum, day) => sum + day.paidTickets, 0), 2);
  assert.equal(summary.days.reduce((sum, day) => sum + day.complimentaryTickets, 0), 1);
  const compDay = summary.days.find(day => day.channels.some(channel => channel.complimentaryTickets));
  assert.deepEqual(compDay.channels.map(channel => channel.label), ['POS Cash','POS Card','POS Complimentary','Online']);
  assert.equal(compDay.channels[2].sales, 0);
  const compHours = summary.hourly[compDay.date];
  assert.equal(compHours.reduce((sum, point) => sum + point.channels[2].complimentaryTickets, 0), 1);
  assert.equal(compHours.reduce((sum, point) => sum + point.channels[2].sales, 0), 0);
  db.exec("UPDATE orders SET status='REVOKED' WHERE id='ord_comp'");
  assert.equal((await collectSummary(env)).days.reduce((sum, day) => sum + day.complimentaryTickets, 0), 0, "revocation removes complimentary counts too");

  // Keep the duplicate Ops report SQL identical: all runtimes share the same totals.
  const opsPath = [
    path.resolve(__dirname, "../../../backend/viramayak-ops/src/lib/summary-collector.mjs"),
    path.resolve(__dirname, "../../backend/viramayak-ops/src/routes/summary.ts"),
  ].find((candidate) => fs.existsSync(candidate));
  if (opsPath) {
    const opsSource = fs.readFileSync(opsPath, "utf8");
    const opsSql = opsSource.match(/export const SUMMARY_SQL = `([\s\S]*?)`;/)[1];
    assert.equal(opsSql.replace(/\r\n/g, "\n"), SUMMARY_SQL.replace(/\r\n/g, "\n"));
  } else {
    console.log(
      "Sibling Ops SQL parity skipped in standalone checkout; local summary behavior remains tested.",
    );
  }

  // Test credentials are generated only in memory; no real PIN, cookies or keys are loaded.
  const pin = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100000000).padStart(8, "0");
  const wrongPin = String((Number(pin) + 1) % 100000000).padStart(8, "0");
  const secured = {
    DB: database,
    PORTAL_PIN: pin,
    PORTAL_SESSION_KEY: crypto.randomUUID() + crypto.randomUUID(),
  };
  const unlock = (value, source = "192.0.2.1", extra = {}) =>
    handleReportRequest(
      new Request("https://portal.example.test/api/unlock", {
        method: "POST",
        headers: {
          Origin: "https://portal.example.test",
          "Content-Type": "application/json",
          "CF-Connecting-IP": source,
          ...extra,
        },
        body: JSON.stringify({ pin: value }),
      }),
      { ...secured },
    );
  const responses = await Promise.all(Array.from({ length: 12 }, () => unlock(wrongPin)));
  assert.equal(responses.filter((response) => response.status === 401).length, 5);
  assert.equal(responses.filter((response) => response.status === 429).length, 7);
  assert(
    Number(responses.find((response) => response.status === 429).headers.get("Retry-After")) > 0,
  );
  assert.equal(
    db
      .prepare("SELECT attempt_count FROM verifier_pin_attempts WHERE ip_key = 'portal:v1:global'")
      .get().attempt_count,
    5,
  );
  assert.equal(
    db
      .prepare("SELECT count(*) AS n FROM verifier_pin_attempts WHERE ip_key LIKE '%192.0.2.%'")
      .get().n,
    0,
  );
  // Restarted Worker environments read the same durable counters.
  assert.equal((await unlock(pin)).status, 429);
  for (let i = 0; i < 95; i++)
    assert.equal((await unlock(wrongPin, `198.51.100.${i + 1}`)).status, 401);
  assert.equal((await unlock(pin, "203.0.113.1")).status, 429);
  db.exec("UPDATE verifier_pin_attempts SET window_started_at = datetime('now', '-16 minutes')");
  const allowed = await unlock(pin);
  assert.equal(allowed.status, 200);
  const session = allowed.headers.get("Set-Cookie");
  assert(
    session.includes("HttpOnly") &&
      session.includes("Secure") &&
      session.includes("SameSite=Strict"),
  );
  const report = await handleReportRequest(
    new Request("https://portal.example.test/summary.json", {
      headers: { Cookie: session.split(";")[0] },
    }),
    secured,
    { fixture: true },
  );
  assert.equal(report.status, 200);
  assert.equal(
    (await unlock(pin, "203.0.113.2", { Origin: "https://elsewhere.example.test" })).status,
    403,
  );
  assert.equal(
    (
      await handleReportRequest(
        new Request("https://portal.example.test/api/unlock", {
          method: "POST",
          headers: {
            Origin: "https://portal.example.test",
            "Content-Type": "application/json",
            "CF-Connecting-IP": "192.0.2.3",
          },
          body: JSON.stringify({ pin }),
        }),
        { ...secured, DB: undefined },
      )
    ).status,
    503,
  );
  // Adding the optional POS category must include both stock and ledger totals.
  db.exec("INSERT INTO ticket_categories (id,name,total_seats,available_seats) VALUES ('cat_pos_200','STUDENT PASS 200',54,53)");
  sale("ord_pos_200", 200, "POS_CASH", today);
  db.exec("UPDATE issued_tickets SET category_id='cat_pos_200' WHERE order_id='ord_pos_200'; UPDATE order_items SET category_id='cat_pos_200' WHERE order_id='ord_pos_200'");
  summary = await collectSummary(env);
  assert.equal(summary.inventory.capacity, 94);
  assert.equal(summary.inventory.categories.find(row => row.id === 'cat_pos_200').remainingSeats, 53);
  assert.equal(summary.days.reduce((sum, day) => sum + day.categories.find(row => row.id === 'cat_pos_200').paidTickets, 0), 1);
  assert.equal(summary.days.reduce((sum, day) => sum + day.confirmedSales, 0), 18200);
  db.exec("UPDATE orders SET status='REVOKED' WHERE id='ord_pos_200'; UPDATE ticket_categories SET available_seats=54 WHERE id='cat_pos_200'");
  summary = await collectSummary(env);
  assert.equal(summary.days.reduce((sum, day) => sum + day.confirmedSales, 0), 18000);
  assert.equal(summary.days.reduce((sum, day) => sum + day.categories.find(row => row.id === 'cat_pos_200').paidTickets, 0), 0);
  db.close();
  console.log(
    "Summary: approved/revoked totals and matching Ops SQL; concurrent, distributed, restart, expiry, session and fail-closed PIN regressions passed.",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
