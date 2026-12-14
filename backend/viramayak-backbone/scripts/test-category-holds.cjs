// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { DatabaseSync } = require("node:sqlite");
const { webcrypto } = require("node:crypto");
const ts = require("typescript");

const repo = path.resolve(__dirname, "..");
const encoder = new TextEncoder();
const modules = new Map();
function load(file) {
  file = path.resolve(file);
  if (modules.has(file)) return modules.get(file).exports;
  const module = { exports: {} };
  modules.set(file, module);
  const output = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(output, {
    module, exports: module.exports, console, Date, URL, Request, Response, Headers,
    TextEncoder, TextDecoder, crypto: webcrypto, Uint8Array, ArrayBuffer, Map, Set,
    require(id) {
      if (id.startsWith(".")) return load(path.resolve(path.dirname(file), `${id}.ts`));
      if (id === "../lib/honeybadger") return { reportErrorToHoneybadger() {} };
      return require(id);
    },
  }, { filename: file });
  return module.exports;
}

async function main() {
  const local = new DatabaseSync(":memory:");
  const categories = new Map([["cat_std", 2], ["cat_vip", 1]]);
  const orders = new Set();
  const ownerReferences = new Set();
  const DB = {
    prepare(sql) {
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async all() {
          if (/SELECT id, available_seats FROM ticket_categories/.test(sql))
            return { results: args.filter(id => categories.has(id)).map(id => ({ id, available_seats: categories.get(id) })) };
          if (/SELECT id, name, price, total_seats, available_seats FROM ticket_categories/.test(sql))
            return { results: [...categories].map(([id, available_seats]) => ({ id, name: id, price: 1, total_seats: 3, available_seats })) };
          if (/SELECT id FROM orders WHERE id IN/.test(sql))
            return { results: args.filter(id => orders.has(id)).map(id => ({ id })) };
          return { results: [] };
        },
        async first() {
          if (/SELECT id FROM orders WHERE clerk_user_id = \? AND reference_code = \?/.test(sql))
            return ownerReferences.has(`${args[0]}:${args[1]}`) ? { id: "ord_committed0001" } : null;
          return null;
        },
        async run() { return { success: true, meta: { changes: 0 } }; },
      };
    },
  };
  let alarm = null;
  const state = {
    storage: {
      sql: { exec(sql, ...args) { return local.prepare(sql).all(...args); } },
      transactionSync(work) { local.exec("BEGIN IMMEDIATE"); try { const result = work(); local.exec("COMMIT"); return result; } catch (error) { local.exec("ROLLBACK"); throw error; } },
      async setAlarm(value) { alarm = value; },
      async deleteAlarm() { alarm = null; },
    },
    waitUntil() {},
  };
  const secret = "synthetic-category-hold-secret";
  const { EventInventoryDO } = load(path.join(repo, "src/durable-objects/event-inventory-do.ts"));
  const { createInventoryDoRequest } = load(path.join(repo, "src/lib/inventory-do-auth.ts"));
  const inventory = new EventInventoryDO(state, { DB, TICKET_HMAC_SECRET: secret });
  await inventory.ensureInitialized();

  const payload = (ownerId, referenceCode, items, durationMinutes = 15) => ({ ownerId, referenceCode, items, durationMinutes });
  const acquire = (data) => createInventoryDoRequest("/category-hold/acquire", data, secret);
  assert.equal((await inventory.fetch(new Request("https://inventory/category-hold/acquire", { method: "POST", body: "{}" }))).status, 401,
    "unsigned callers cannot create category holds");
  const signedButAltered = await acquire(payload("customer-x", "VMK67892", [{ categoryId: "cat_std", quantity: 1 }]));
  const altered = new Request(signedButAltered.url, {
    method: "POST", headers: signedButAltered.headers,
    body: JSON.stringify(payload("customer-x", "VMK67892", [{ categoryId: "cat_std", quantity: 2 }])),
  });
  assert.equal((await inventory.fetch(altered)).status, 401, "changing a signed inventory payload is rejected");

  let response = await inventory.fetch(await acquire(payload("customer-a", "VMK23456", [{ categoryId: "cat_std", quantity: 2 }])));
  assert.equal(response.status, 200, "first checkout holds available category quantity");
  assert.ok(Number.isFinite(alarm), "DO alarm is scheduled for hold expiry");

  response = await inventory.fetch(await acquire(payload("customer-b", "VMK34567", [{ categoryId: "cat_std", quantity: 1 }])));
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, "TEMPORARILY_HELD", "active holds are reported separately from sellout");

  const availability = await inventory.fetch(await createInventoryDoRequest("/category-availability", {}, secret));
  assert.equal((await availability.json()).categories.find(category => category.id === "cat_std").available_seats, 0);

  // Simulate production D1 commit succeeding while hold release was interrupted.
  // D1 has already decremented stock and now owns the order state.
  response = await inventory.fetch(await acquire({ ...payload("customer-a", "VMK23456", [{ categoryId: "cat_std", quantity: 2 }]), orderId: "ord_checkout1234" }));
  assert.equal(response.status, 200, "final reservation links the temporary hold to its order ID");
  categories.set("cat_std", 0);
  orders.add("ord_checkout1234");
  ownerReferences.add("customer-a:VMK23456");
  inventory.lastCategoryHoldReconciliation = 0;
  const reconciled = await inventory.fetch(await createInventoryDoRequest("/category-availability", {}, secret));
  assert.equal((await reconciled.json()).categories.find(category => category.id === "cat_std").available_seats, 0);
  assert.equal(local.prepare("SELECT count(*) AS count FROM category_holds WHERE order_id='ord_checkout1234'").get().count, 0,
    "a D1 order removes its stale DO hold instead of double-counting it");
  response = await inventory.fetch(await acquire(payload("customer-a", "VMK23456", [{ categoryId: "cat_std", quantity: 1 }])));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).alreadyCommitted, true, "a delayed draft must not re-create a hold for an order already in D1");
  assert.equal(local.prepare("SELECT count(*) AS count FROM category_holds WHERE reference_code='VMK23456'").get().count, 0);

  response = await inventory.fetch(await acquire(payload("customer-c", "VMK45678", [{ categoryId: "cat_std", quantity: 1 }])));
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, "SOLD_OUT", "D1 sellout is distinct from another checkout's active hold");

  response = await inventory.fetch(await acquire(payload("customer-d", "VMK56789", [{ categoryId: "cat_vip", quantity: 1 }], 2)));
  assert.equal(response.status, 200);
  const expiry = local.prepare("SELECT expires_at FROM category_holds WHERE owner_id='customer-d'").get().expires_at;
  local.prepare("UPDATE category_holds SET expires_at=? WHERE owner_id='customer-d'").run(Date.now() - 1);
  await inventory.sweepExpiredLocks();
  assert.equal(local.prepare("SELECT count(*) AS count FROM category_holds WHERE owner_id='customer-d'").get().count, 0,
    "expired category holds are removed by the alarm sweep");
  assert.ok(expiry > Date.now() - 60_000);

  const replayable = await acquire(payload("customer-e", "VMK67892", [{ categoryId: "cat_vip", quantity: 1 }], 2));
  const replay = replayable.clone();
  assert.equal((await inventory.fetch(replayable)).status, 200);
  assert.equal((await inventory.fetch(replay)).status, 409, "the same signed nonce cannot be replayed");
  assert.equal((await inventory.fetch(await createInventoryDoRequest("/category-hold/release", {
    ownerId: "customer-e", referenceCode: "VMK67892",
  }, secret))).status, 200);

  console.log("Category hold checks passed: signed access, contention, sellout, D1 reconciliation and expiry cleanup.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
