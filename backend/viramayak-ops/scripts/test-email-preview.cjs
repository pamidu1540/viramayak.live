// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");
const ts = require("typescript");

const sourceRoot = path.join(__dirname, "../src");
const scope = { COCKPIT_ORDER_SCOPE: "1 = 1", COCKPIT_ACTIVITY_SCOPE: "1 = 1" };
const stubbed = new Set([
  "../lib/crypto", "../lib/ticket-allocation", "../lib/cloudflare", "../lib/ocr",
  "../lib/queue-producer", "../queue/consumer", "../lib/validation",
  "../lib/task-outbox", "../lib/atomic-write", "../lib/telegram-notifications",
]);

function load(file, cache = new Map()) {
  const fullPath = path.resolve(sourceRoot, file);
  if (cache.has(fullPath)) return cache.get(fullPath).exports;
  const module = { exports: {} };
  cache.set(fullPath, module);
  const source = ts.transpileModule(fs.readFileSync(fullPath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const localRequire = (name) => {
    if (name === "../lib/cockpit-scope") return scope;
    if (name === "../lib/honeybadger") return { reportRequestError() {} };
    if (stubbed.has(name)) return {};
    if (name.startsWith(".")) {
      const resolved = path.resolve(path.dirname(fullPath), name);
      return load(/\.ts$/.test(resolved) ? resolved : `${resolved}.ts`, cache);
    }
    return require(name);
  };
  vm.runInNewContext(source, {
    module, exports: module.exports, require: localRequire, console,
    Buffer, crypto: webcrypto, TextEncoder, TextDecoder, URL, URLSearchParams,
    Request, Response, Headers, AbortSignal, setTimeout, clearTimeout,
    btoa: (value) => Buffer.from(value, "binary").toString("base64"),
    atob: (value) => Buffer.from(value, "base64").toString("binary"),
  }, { filename: fullPath });
  return module.exports;
}

const order = {
  id: "ord_12345678", status: "UNDER_REVIEW", reference_code: "VMK23456",
  attendee_name: "Preview Buyer", category_id: "cat_std", category_name: "Main Floor",
  quantity: 3, amount_due: 7000, created_at: "2026-10-27 10:00:00",
  items_json: JSON.stringify([
    { categoryId: "cat_std", quantity: 2 },
    { categoryId: "cat_vip", quantity: 1 },
  ]),
};
const categories = [
  { id: "cat_std", name: "Main Floor", price: 1000 },
  { id: "cat_vip", name: "VIP Lounge", price: 5000 },
];
let reads = 0;
let writes = 0;
const DB = {
  prepare(sql) {
    let params = [];
    const statement = {
      bind(...values) { params = values; return statement; },
      async first() { reads++; assert.equal(params[0], order.id); return order; },
      async all() { reads++; assert.deepEqual(params, ["cat_std", "cat_vip"]); return { results: categories }; },
      async run() { writes++; return { meta: { changes: 0 } }; },
    };
    assert.match(sql, /FROM orders|FROM ticket_categories/);
    return statement;
  },
  async batch() { writes++; },
};

async function main() {
  const { handleAdminRoutes } = load("routes/admin.ts");
  const request = new Request("https://payment.viramayak.live/api/admin/orders/email-preview?orderId=ord_12345678");
  const context = {
    request, env: { DB }, ctx: { waitUntil() {} }, url: new URL(request.url),
    isFullyUnlocked: true, isGate2Passed: true, secretKey: "test-only",
    CORS_HEADERS: {}, jsonResponse: (data, status = 200) => Response.json(data, { status }),
    adminJsonResponse: (data, status = 200, headers = {}) => Response.json(data, { status, headers }),
  };

  const response = await handleAdminRoutes(context);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const preview = await response.json();
  assert.match(preview.subject, /VMK23456/);
  assert.match(preview.html, /Dear <strong>Preview Buyer<\/strong>/);
  assert.match(preview.html, /Main Floor × 2 \+ VIP Lounge × 1/);
  assert.match(preview.html, /3 Pass\(es\)/);
  assert.doesNotMatch(preview.html, /preview-only/);
  assert.equal(writes, 0, "preview must never mutate D1 or enqueue email delivery");

  const denied = await handleAdminRoutes({ ...context, isFullyUnlocked: false });
  assert.equal(denied.status, 403);
  assert.equal(reads, 2, "unauthenticated preview requests must not read order data");
  console.log("Cockpit email preview checks passed: real confirmation template, multi-category counts, no dispatch, staff-only access.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
