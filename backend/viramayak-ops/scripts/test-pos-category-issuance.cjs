// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const { DatabaseSync } = require("node:sqlite");

require.extensions[".ts"] = (module, filename) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  module._compile(outputText, filename);
};
const { handlePosRoutes } = require("../src/routes/pos.ts");
const sqlite = new DatabaseSync(":memory:");
sqlite.exec(`
  CREATE TABLE ticket_categories (id TEXT PRIMARY KEY, name TEXT, price REAL, available_seats INTEGER, is_active INTEGER);
  INSERT INTO ticket_categories VALUES ('cat_std','Main Floor',1000,10,1), ('cat_vip','VIP Lounge',5000,5,1), ('inactive','Inactive',1000,5,0);
  CREATE TABLE orders (id TEXT PRIMARY KEY, clerk_user_id TEXT, attendee_email TEXT, category_id TEXT, reference_code TEXT UNIQUE, quantity INTEGER, amount_due REAL, status TEXT, attendee_name TEXT, attendee_phone TEXT, attendee_nic TEXT, items_json TEXT, seat_numbers_json TEXT, bank_tx_ref TEXT, reviewed_by TEXT, verified_at TEXT, expires_at TEXT, created_at TEXT, updated_at TEXT);
  CREATE TABLE issued_tickets (id TEXT PRIMARY KEY, order_id TEXT, clerk_user_id TEXT, category_id TEXT, attendee_name TEXT, ticket_token TEXT, hmac_signature TEXT, secondary_security_key TEXT, is_used INTEGER, created_at TEXT, seat_number TEXT, unit_price REAL);
  CREATE TABLE order_items (id TEXT PRIMARY KEY, order_id TEXT, category_id TEXT, seat_id TEXT, unit_price REAL, quantity INTEGER);
  CREATE TABLE audit_logs (actor_clerk_id TEXT NOT NULL, action TEXT, target_order_id TEXT, details TEXT);
  CREATE TABLE background_tasks (event_id TEXT PRIMARY KEY, order_id TEXT, message TEXT);
  CREATE TABLE dr_sync_logs (event_type TEXT, order_id TEXT, payload TEXT, status TEXT, response_code INTEGER, created_at TEXT);
`);
let beforeBatch = null;
let auditDelay = null;
const DB = {
  prepare(sql) {
    assert.doesNotMatch(sql, /(?:FROM|UPDATE|INTO)\s+seats\b/i, "Category sales must not read or reserve auditorium seats");
    const stmt = sqlite.prepare(sql);
    let params = [];
    const prepared = {
      bind(...values) { params = values; return prepared; },
      async first() { return stmt.get(...params) || null; },
      async all() { return { results: stmt.all(...params) }; },
      async run() {
        if (sql.includes("INSERT INTO dr_sync_logs") && auditDelay) await auditDelay;
        return { meta: { changes: Number(stmt.run(...params).changes) } };
      },
    };
    return prepared;
  },
  async batch(statements) {
    beforeBatch?.(); beforeBatch = null;
    sqlite.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      sqlite.exec("COMMIT");
      return results;
    } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
  },
};
const secretKey = crypto.randomUUID();
const categoryHolds = new Map();
const EVENT_INVENTORY = {
  idFromName(name) { assert.equal(name, "viramayak-2026"); return name; },
  get() { return { async fetch(request) {
    const path = new URL(request.url).pathname;
    assert.ok(request.headers.get("X-Vir-In-Internal-Signature"), "inventory calls must be signed");
    assert.ok(request.headers.get("X-Vir-In-Internal-Timestamp"));
    assert.ok(request.headers.get("X-Vir-In-Internal-Nonce"));
    const payload = await request.json();
    if (path === "/category-availability") return Response.json({ categories: sqlite.prepare("SELECT * FROM ticket_categories WHERE is_active=1").all() });
    if (path === "/category-hold/release") {
      categoryHolds.delete(`${payload.ownerId}:${payload.referenceCode}`);
      return Response.json({ success: true });
    }
    if (path === "/category-hold/acquire") {
      const ownKey = `${payload.ownerId}:${payload.referenceCode}`;
      for (const item of payload.items) {
        const available = Number(sqlite.prepare("SELECT available_seats FROM ticket_categories WHERE id=?").get(item.categoryId)?.available_seats || 0);
        const held = [...categoryHolds.entries()].filter(([key]) => key !== ownKey)
          .flatMap(([, hold]) => hold.items).filter(other => other.categoryId === item.categoryId)
          .reduce((sum, other) => sum + other.quantity, 0);
        if (available - held < item.quantity) return Response.json({ code: "SOLD_OUT", error: "Sold out" }, { status: 409 });
      }
      categoryHolds.set(ownKey, { items: payload.items });
      return Response.json({ success: true });
    }
    return Response.json({ error: "not found" }, { status: 404 });
  } }; },
};
async function issue(items, extra = {}, onResponse = () => {}) {
  const tasks = [];
  const request = new Request("https://pos.example/api/pos/issue", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items, attendeeName: "Sample Buyer", attendeePhone: "0771234567", ...extra }),
  });
  const response = await handlePosRoutes({
    request, url: new URL(request.url), env: { DB, EVENT_INVENTORY }, ctx: { waitUntil: task => tasks.push(task) },
    zeroTrustEmail: "staff@example.test", isFullyUnlocked: true, secretKey,
    adminJsonResponse: (body, status = 200) => Response.json(body, { status }),
  });
  onResponse(response);
  await Promise.all(tasks);
  return { status: response.status, body: await response.json() };
}
const scalar = sql => Object.values(sqlite.prepare(sql).get())[0];
(async () => {
  const request = new Request("https://pos.example/api/pos/categories");
  const categoryContext = {
    request, url: new URL(request.url), env: { DB, EVENT_INVENTORY },
    isFullyUnlocked: true, secretKey,
    adminJsonResponse: (body, status = 200, headers) => Response.json(body, { status, headers }),
  };
  const stock = await handlePosRoutes(categoryContext);
  assert.equal(stock.status, 200);
  assert.equal(stock.headers.get("Cache-Control"), "private, no-store");
  const realTimeout = global.setTimeout;
  let coordinatorSignal;
  global.setTimeout = (callback, delay, ...args) =>
    realTimeout(callback, delay === 5000 ? 5 : delay, ...args);
  try {
    const stalled = await handlePosRoutes({ ...categoryContext, env: {
      DB,
      EVENT_INVENTORY: { ...EVENT_INVENTORY, get: () => ({ fetch(request) {
        coordinatorSignal = request.signal;
        return new Promise(() => {});
      } }) },
    } });
    assert.equal(stalled.status, 503, "a stalled coordinator returns a bounded failure");
    assert.equal(coordinatorSignal.aborted, true);
  } finally {
    global.setTimeout = realTimeout;
  }
  const items = [{ categoryId: "cat_std", quantity: 2 }, { categoryId: "cat_vip", quantity: 1 }];
  assert.equal((await issue(items, { seatIds: ["legacy-seat"] })).status, 400);
  assert.equal((await issue([{ categoryId: "cat_std", seatIds: ["legacy-seat"] }])).status, 400);
  assert.equal(scalar("SELECT count(*) FROM orders"), 0, "Seat payloads must not create orders");
  const idempotencyKey = crypto.randomUUID();
  let finishAudit;
  auditDelay = new Promise(resolve => { finishAudit = resolve; });
  const auditTimeout = setTimeout(finishAudit, 1000);
  let result;
  try {
    result = await issue(items, { idempotencyKey, totalAmount: 1 }, response => {
      assert.equal(response.status, 200);
      assert.equal(scalar("SELECT count(*) FROM dr_sync_logs"), 0, "confirmation must not wait for the audit write");
      finishAudit();
    });
    assert.equal(scalar("SELECT count(*) FROM dr_sync_logs"), 1, "the tracked audit write still completes");
  } finally {
    clearTimeout(auditTimeout);
    finishAudit();
    auditDelay = null;
  }
  assert.equal(result.status, 200);
  assert.equal(result.body.order.totalAmount, 7000);
  assert.equal(result.body.order.tickets.length, 3);
  assert.deepEqual(result.body.order.seats, []);
  assert.ok(result.body.order.tickets.every(ticket => ticket.seatNumber === null));
  assert.equal(scalar("SELECT available_seats FROM ticket_categories WHERE id='cat_std'"), 8);
  assert.equal(scalar("SELECT count(*) FROM order_items WHERE seat_id IS NULL"), 2);
  assert.equal(categoryHolds.size, 0, "committed POS orders release their temporary DO holds");
  result = await issue(items, { idempotencyKey });
  assert.equal(result.body.replayed, true);
  assert.equal(scalar("SELECT count(*) FROM issued_tickets"), 3);
  result = await issue([{ categoryId: "cat_std", quantity: 1 }], { idempotencyKey });
  assert.equal(result.status, 409, "A changed retry must not reuse a sale");
  const before = scalar("SELECT count(*) FROM orders");
  result = await issue([{ categoryId: "cat_std", quantity: 1 }, { categoryId: "cat_vip", quantity: 5 }]);
  assert.equal(result.status, 409);
  assert.equal(scalar("SELECT count(*) FROM orders"), before);
  assert.equal(scalar("SELECT available_seats FROM ticket_categories WHERE id='cat_std'"), 8);
  for (const quantity of [0, -1, 1.5, 21, "2"]) {
    assert.equal((await issue([{ categoryId: "cat_std", quantity }])).status, 400);
  }
  assert.equal((await issue([{ categoryId: "inactive", quantity: 1 }])).status, 400);
  assert.equal((await issue([{ categoryId: "unknown", quantity: 1 }])).status, 400);
  result = await issue([{ categoryId: "cat_vip", quantity: 1 }], { paymentMethod: "COMPLIMENTARY" });
  assert.equal(result.status, 200);
  assert.equal(result.body.order.totalAmount, 0);
  assert.equal(result.body.order.tickets[0].price, 0);
  beforeBatch = () => sqlite.exec("UPDATE ticket_categories SET available_seats=0 WHERE id='cat_std'");
  result = await issue([{ categoryId: "cat_std", quantity: 1 }]);
  assert.equal(result.status, 409, "Stock changing between read and write must roll back issuance");
  assert.equal(scalar("SELECT count(*) FROM issued_tickets"), 4);
  // POS-only allocation participates in normal pricing, DO holds and atomic stock checks.
  sqlite.exec("INSERT INTO ticket_categories VALUES ('cat_pos_200','STUDENT PASS 200',200,54,1)");
  result = await issue([{ categoryId: "cat_pos_200", quantity: 2 }, { categoryId: "cat_vip", quantity: 1 }]);
  assert.equal(result.status, 200);
  assert.equal(result.body.order.totalAmount, 5400);
  assert.equal(result.body.order.tickets.length, 3);
  assert.equal(scalar("SELECT available_seats FROM ticket_categories WHERE id='cat_pos_200'"), 52);
  for (const quantity of [20, 20, 12]) {
    result = await issue([{ categoryId: "cat_pos_200", quantity }]);
    assert.equal(result.status, 200);
    assert.equal(result.body.order.totalAmount, quantity * 200);
  }
  assert.equal(scalar("SELECT available_seats FROM ticket_categories WHERE id='cat_pos_200'"), 0);
  const availabilityRequest = new Request('https://pos.example/api/pos/categories');
  for (const unlocked of [false, true]) {
    const response = await handlePosRoutes({ request: availabilityRequest, url: new URL(availabilityRequest.url), env: { DB, EVENT_INVENTORY }, isFullyUnlocked: unlocked, secretKey, adminJsonResponse: (body, status = 200, headers = {}) => Response.json(body, { status, headers }) });
    assert.equal(response.status, unlocked ? 200 : 401);
    if (unlocked) {
      assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
      assert.equal((await response.json()).categories.find(row => row.id === 'cat_pos_200').available_seats, 0);
    }
  }
  const soldOutOrders = scalar("SELECT count(*) FROM orders");
  assert.equal((await issue([{ categoryId: "cat_pos_200", quantity: 1 }])).status, 409);
  assert.equal(scalar("SELECT count(*) FROM orders"), soldOutOrders);
  const actualNow = Date.now;
  Date.now = () => Date.parse("2026-11-12T11:11:00+05:30");
  try {
    sqlite.exec("UPDATE ticket_categories SET available_seats=5 WHERE id IN ('cat_std','cat_vip'); INSERT INTO ticket_categories VALUES ('cat_gen','Comfort Zone',2000,10,1)");
    const offerItems = [{ categoryId: "cat_std", quantity: 1 }, { categoryId: "cat_vip", quantity: 1 }, { categoryId: "cat_gen", quantity: 2 }];
    assert.equal((await issue(offerItems, { applyDiscount: true, expectedAmount: 10000 })).status, 409);
    assert.equal((await issue(offerItems, { applyDiscount: "true" })).status, 400);
    assert.equal((await issue(offerItems, { applyDiscount: true, paymentMethod: "COMPLIMENTARY" })).status, 400);
    assert.equal(scalar("SELECT count(*) FROM orders"), soldOutOrders);
    const normalSale = await issue(offerItems, { applyDiscount: false, expectedAmount: 10000 });
    assert.equal(normalSale.status, 200);
    assert.equal(normalSale.body.order.totalAmount, 10000);
    assert.equal(normalSale.body.order.attendeeName, "Sample Buyer");
    const idempotencyKey = crypto.randomUUID();
    const offerSale = await issue(offerItems, { applyDiscount: true, expectedAmount: 8900, idempotencyKey });
    assert.equal(offerSale.status, 200);
    assert.equal(offerSale.body.order.totalAmount, 8900);
    assert.equal(offerSale.body.order.attendeeName, "Sample Buyer (11.11 Discount)");
    assert.equal(scalar("SELECT amount_due FROM orders WHERE id = '" + offerSale.body.order.id + "'"), 8900);
    assert.deepEqual(offerSale.body.order.tickets.map(ticket => ticket.price), [890, 4450, 1780, 1780]);
    assert.equal((await issue(offerItems, { applyDiscount: true, expectedAmount: 8900, idempotencyKey })).body.replayed, true);
    assert.equal((await issue(offerItems, { applyDiscount: false, idempotencyKey })).status, 409);
    assert.equal((await issue(offerItems, { apply1516Offer: true, expectedAmount: 9000 })).status, 200);
    Date.now = () => Date.parse("2026-11-15T12:00:00+05:30");
    assert.equal((await issue(offerItems, { apply1516Offer: true, applyDiscount: true })).status, 400);
    assert.equal((await issue(offerItems, { apply1516Offer: true, paymentMethod: "COMPLIMENTARY" })).status, 400);
    sqlite.exec("UPDATE ticket_categories SET available_seats=10 WHERE id IN ('cat_std','cat_gen')");
    const newer = await issue([{ categoryId: "cat_std", quantity: 4 }, { categoryId: "cat_gen", quantity: 2 }], { apply1516Offer: true, expectedAmount: 6200 });
    assert.equal(newer.status, 200);
    assert.equal(newer.body.order.totalAmount, 6200);
    assert.equal(newer.body.order.attendeeName, "(15/16 Offer) Sample Buyer");
    assert.deepEqual(newer.body.order.tickets.map(ticket => ticket.price), [800, 800, 800, 800, 1500, 1500]);
    Date.now = () => Date.parse("2026-11-17T00:00:00+05:30");
    assert.equal((await issue(offerItems, { apply1516Offer: true, expectedAmount: 9000 })).status, 200);

  } finally {
    Date.now = actualNow;
  }
  console.log("Category POS issuance passed: pricing, quantities, no seats, replay, stock conflicts, and complimentary passes.");
})().catch(error => { console.error(error); process.exitCode = 1; });
