// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");
const ts = require("typescript");

const sourceRoot = path.join(__dirname, "../src");
function loader(stubs = {}, extra = {}) {
  const cache = new Map();
  function load(file) {
    const fullPath = path.resolve(sourceRoot, file);
    if (cache.has(fullPath)) return cache.get(fullPath).exports;
    const module = { exports: {} };
    cache.set(fullPath, module);
    const source = ts.transpileModule(fs.readFileSync(fullPath, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const localRequire = (name) => {
      if (stubs[name]) return stubs[name];
      if (name.startsWith(".")) {
        const resolved = path.resolve(path.dirname(fullPath), name);
        return load(/\.(?:ts|mjs)$/.test(resolved) ? resolved : `${resolved}.ts`);
      }
      return require(name);
    };
    vm.runInNewContext(source, {
      module, exports: module.exports, require: localRequire, console,
      Buffer, crypto: webcrypto, TextEncoder, TextDecoder, URL, URLSearchParams,
      Request, Response, Headers, AbortSignal, setTimeout,
      btoa: (value) => Buffer.from(value, "binary").toString("base64"),
      atob: (value) => Buffer.from(value, "base64").toString("binary"),
      ...extra,
    }, { filename: fullPath });
    return module.exports;
  }
  return load;
}

async function staffAuthorization() {
  const pair = await webcrypto.subtle.generateKey({
    name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256",
  }, true, ["sign", "verify"]);
  const jwk = { ...(await webcrypto.subtle.exportKey("jwk", pair.publicKey)), kid: "test-key", alg: "RS256" };
  const encoded = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const assertionFor = async (audience, email = "staff@example.invalid") => {
    const payload = `${encoded({ alg: "RS256", kid: jwk.kid })}.${encoded({
      iss: "https://test.cloudflareaccess.com", sub: "test-operator", email,
      aud: [audience], exp: Math.floor(Date.now() / 1000) + 3600,
    })}`;
    const signature = await webcrypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, Buffer.from(payload));
    return `${payload}.${Buffer.from(signature).toString("base64url")}`;
  };
  const load = loader({
    "./cockpit-html": { renderCockpitHtml: () => "" },
    "./cockpit-client-bundle": { renderCockpitClientJs: () => "" },
    "./cockpit-css-bundle": { renderCockpitCss: () => "" },
    "./pos-html": { renderPosHtml: () => "", renderPosClientJs: () => "", renderPosCss: () => "" },
    "./summary-html": { renderSummaryHtml: () => "", renderSummaryClientJs: () => "", renderSummaryCss: () => "" },
  }, {
    fetch: async (url) => {
      assert.match(String(url), /\/cdn-cgi\/access\/certs$/);
      return Response.json({ keys: [jwk] });
    },
  });
  const worker = load("index.ts").default;
  const random = () => Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString("hex");
  const env = {
    ACCESS_TEAM_DOMAIN: "test.cloudflareaccess.com",
    ACCESS_POS_AUD: "pos-audience", ACCESS_COCKPIT_AUD: "cockpit-audience",
    TICKET_HMAC_SECRET: random(), POS_PIN: random(), VERIFIER_PIN: random(),
    DB: { prepare() { return {
      bind() { return this; }, async first() { return null; },
      async all() { return { results: [] }; }, async run() { return { meta: { changes: 1 } }; },
    }; } },
  };
  const ctx = { waitUntil(promise) { promise.catch(() => {}); } };
  const posAssertion = await assertionFor("pos-audience");
  const cockpitAssertion = await assertionFor("cockpit-audience");
  const request = (host, route, assertion, headers = {}, body) => new Request(`https://${host}${route}`, {
    method: body ? "POST" : "GET",
    headers: { "CF-Access-Jwt-Assertion": assertion, "Content-Type": "application/json", ...headers },
    body: body && JSON.stringify(body),
  });
  const login = async (host, app, assertion, pin) => {
    const response = await worker.fetch(request(host, `/api/${app}/auth/verify-pin`, assertion, {}, { pin }), env, ctx);
    assert.equal(response.status, 200);
    return response.headers.get("Set-Cookie").split(";")[0];
  };
  const posCookie = await login("pos.viramayak.live", "pos", posAssertion, env.POS_PIN);
  const cockpitCookie = await login("payment.viramayak.live", "admin", cockpitAssertion, env.VERIFIER_PIN);
  const token = (cookie) => cookie.slice(cookie.indexOf("=") + 1);
  const call = (host, route, assertion, headers = {}) => worker.fetch(request(host, route, assertion, headers), env, ctx);

  assert.equal((await call("pos.viramayak.live", "/api/pos/activity", posAssertion, { Cookie: posCookie })).status, 200);
  assert.equal((await call("pos.viramayak.live", "/api/admin/pos/activity", posAssertion, { Cookie: posCookie })).status, 200);
  assert.equal((await call("payment.viramayak.live", "/api/admin/background-tasks", cockpitAssertion, { Cookie: cockpitCookie })).status, 200);
  assert.equal((await call("payment.viramayak.live", "/api/admin/background-tasks", cockpitAssertion, { Authorization: `Bearer ${token(cockpitCookie)}` })).status, 200);
  assert.equal((await call("pos.viramayak.live", "/api/admin/background-tasks", posAssertion, { Authorization: `Bearer ${token(posCookie)}` })).status, 404);
  assert.equal((await call("payment.viramayak.live", "/api/admin/background-tasks", cockpitAssertion, { Authorization: `Bearer ${token(posCookie)}` })).status, 403);
  assert.equal((await call("payment.viramayak.live", "/api/pos/activity", cockpitAssertion, { Cookie: posCookie })).status, 404);
  assert.equal((await call("payment.viramayak.live", "/api/admin/background-tasks", posAssertion, { Cookie: cockpitCookie })).status, 403);
  assert.equal((await call("pos.viramayak.live", "/api/pos/activity", posAssertion, { Cookie: `__Secure-viramayak_pos_session=${token(cockpitCookie)}` })).status, 401);
  assert.equal((await call("payment.viramayak.live", "/api/admin/background-tasks", await assertionFor("cockpit-audience", "other@example.invalid"), { Cookie: cockpitCookie })).status, 403);
  assert.equal((await call("localhost", "/api/pos/activity", posAssertion, { Cookie: posCookie })).status, 200);
  assert.equal((await call("localhost", "/api/admin/background-tasks", posAssertion, { Authorization: `Bearer ${token(posCookie)}` })).status, 403);

  const { signStaffSession, verifyStaffSession } = load("lib/crypto.ts");
  const expired = await signStaffSession("staff@example.invalid", Date.now() - 1, env.TICKET_HMAC_SECRET, "cockpit");
  assert.equal((await verifyStaffSession(expired, env.TICKET_HMAC_SECRET, "cockpit")).valid, false);
  const legacyPayload = `staff@example.invalid:${Date.now() + 100000}`;
  const signingKey = await webcrypto.subtle.importKey("raw", Buffer.from(env.TICKET_HMAC_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const legacySignature = Buffer.from(await webcrypto.subtle.sign("HMAC", signingKey, Buffer.from(legacyPayload))).toString("hex");
  assert.equal((await verifyStaffSession(`${legacyPayload}.${legacySignature}`, env.TICKET_HMAC_SECRET, "cockpit")).valid, false);
  assert.equal((await verifyStaffSession(`${token(cockpitCookie)}x`, env.TICKET_HMAC_SECRET, "cockpit")).valid, false);
}

async function receiptReplacement() {
  let finishReading;
  let readingStarted;
  const reading = new Promise((resolve) => { readingStarted = resolve; });
  let receiptKey = "slips/current.png";
  let savedText = "newer receipt result";
  const load = loader({ "../lib/ocr": { runGeminiVisionOcr: async () => {
    readingStarted();
    return new Promise((resolve) => { finishReading = resolve; });
  } } });
  const { handleAdminRoutes } = load("routes/admin.ts");
  const db = { prepare(sql) {
    let args;
    return {
      bind(...values) { args = values; return this; },
      async first() { return { id: "order-test", slip_r2_key: receiptKey }; },
      async run() {
        assert.ok(sql.includes("AND slip_r2_key = ?"));
        if (args[2] !== receiptKey) return { meta: { changes: 0 } };
        savedText = args[0];
        return { meta: { changes: 1 } };
      },
    };
  } };
  const json = (body, status = 200) => Response.json(body, { status });
  const call = () => handleAdminRoutes({
    request: new Request("https://payment.viramayak.live/api/admin/orders/run-ocr", { method: "POST", body: JSON.stringify({ orderId: "order-test" }) }),
    url: new URL("https://payment.viramayak.live/api/admin/orders/run-ocr"),
    env: { DB: db, GEMINI_API_KEY: webcrypto.randomUUID(), BUCKET: { get: async () => ({ arrayBuffer: async () => new ArrayBuffer(1) }) } },
    ctx: { waitUntil() {} }, isFullyUnlocked: true, zeroTrustEmail: "staff@example.invalid",
    adminJsonResponse: json, jsonResponse: json,
  });
  const stale = call();
  await reading;
  receiptKey = "slips/replacement.png";
  finishReading({ raw_text: "old receipt result" });
  const conflict = await stale;
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, "RECEIPT_CHANGED");
  assert.equal(savedText, "newer receipt result");

  const unchanged = call();
  await new Promise((resolve) => setTimeout(resolve, 0));
  finishReading({ raw_text: "current receipt result" });
  assert.equal((await unchanged).status, 200);
  assert.equal(JSON.parse(savedText).raw_text, "current receipt result");
}

async function categoryApproval() {
  const load = loader({ "../lib/queue-producer": { async dispatchBundledTask() {} } });
  const { assertBookedCategoryCounts } = load("lib/ticket-allocation.ts");
  const categories = ["cat_std", "cat_prem", "cat_std"];
  assert.doesNotThrow(() => assertBookedCategoryCounts(categories, [
    { category_id: "cat_prem", quantity: 1 }, { category_id: "cat_std", quantity: 2 },
  ]));
  for (const rows of [[], [{ category_id: "cat_std", quantity: 3 }],
    [{ category_id: "cat_std", quantity: 0 }], [{ category_id: "cat_std", quantity: null }]]) {
    assert.throws(() => assertBookedCategoryCounts(categories, rows));
  }
  const { handleAdminRoutes } = load("routes/admin.ts");
  const json = (body, status = 200) => Response.json(body, { status });
  const order = {
    id: "order-test", status: "UNDER_REVIEW", cockpit_visible: 1,
    quantity: 3, category_id: "cat_std", attendee_name: "Test attendee", amount_due: 5000,
    items_json: JSON.stringify([{ categoryId: "cat_std", quantity: 2 }, { categoryId: "cat_prem", quantity: 1 }]),
  };
  let categoryItems = [{ category_id: "cat_std", quantity: 2, unit_price: 1000 }, { category_id: "cat_prem", quantity: 1, unit_price: 3000 }];
  let committed = [];
  const db = {
    prepare(sql) {
      assert.doesNotMatch(sql, /FROM seats/i, "Approval must not read missing seat state");
      assert.doesNotMatch(sql, /UPDATE seats/i, "Category approval must not mutate physical seats");
      return {
        sql, values: [], bind(...values) { this.values = values; return this; },
        async first() { return order; },
        async all() {
          if (sql.includes("FROM order_items")) return { results: categoryItems };
          return { results: [{ id: "cat_std", name: "Standard", price: 1000 }, { id: "cat_prem", name: "Premium", price: 3000 }] };
        },
      };
    },
    async batch(statements) { committed = statements; return statements.map(() => ({ meta: { changes: 1 } })); },
  };
  const pending = [];
  const context = () => ({
    request: new Request("https://payment.viramayak.live/api/admin/orders/verify", { method: "POST", body: JSON.stringify({ orderId: order.id, action: "APPROVE" }) }),
    url: new URL("https://payment.viramayak.live/api/admin/orders/verify"), env: { DB: db },
    ctx: { waitUntil(promise) { pending.push(promise); } }, isFullyUnlocked: true, zeroTrustEmail: "staff@example.invalid",
    secretKey: "synthetic-fixture-only-key", adminJsonResponse: json, jsonResponse: json,
  });
  for (const seatMetadata of [undefined, null, "[]", "malformed obsolete value"]) {
    order.seat_numbers_json = seatMetadata;
    committed = [];
    const response = await handleAdminRoutes(context());
    assert.equal(response.status, 200, await response.text());
    const inserts = committed.filter(statement => /INSERT INTO issued_tickets/.test(statement.sql));
    assert.equal(inserts.length, 3);
    assert.ok(inserts.every(statement => statement.values[8] === null));
    assert.equal(new Set(inserts.map(statement => statement.values[5])).size, 3, "Each pass needs a unique QR token");
    assert.deepEqual(Array.from(inserts, statement => statement.values[3]), ["cat_std", "cat_std", "cat_prem"]);
  }
  categoryItems = [];
  committed = [];
  assert.equal((await handleAdminRoutes(context())).status, 409);
  assert.equal(committed.length, 0, "Missing category allocation must stop before issuance");
  await Promise.all(pending);
}

(async () => {
  await staffAuthorization();
  await receiptReplacement();
  await categoryApproval();
  console.log("Staff boundary regressions passed: scoped sessions/Access hosts, receipt replacement, and category/count approval without seat metadata.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
