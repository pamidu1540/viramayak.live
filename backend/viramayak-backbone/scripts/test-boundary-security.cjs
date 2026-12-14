// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { webcrypto } = require("node:crypto");

globalThis.crypto = webcrypto;

function loadTypeScript(relativePath, stubs = {}) {
  const filename = path.resolve(__dirname, "../src", relativePath);
  const source = fs.readFileSync(filename, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  const localRequire = (id) => {
    if (Object.hasOwn(stubs, id)) return stubs[id];
    if (id.startsWith("./") || id.startsWith("../")) {
      const resolved = path.resolve(path.dirname(filename), id);
      const tsPath = resolved.endsWith(".ts") ? resolved : `${resolved}.ts`;
      if (fs.existsSync(tsPath)) {
        return loadTypeScript(path.relative(path.resolve(__dirname, "../src"), tsPath), stubs);
      }
    }
    return require(id);
  };
  vm.runInNewContext(output, {
    module,
    exports: module.exports,
    require: localRequire,
    crypto: globalThis.crypto,
    fetch: (...args) => globalThis.fetch(...args),
    atob: (value) => Buffer.from(value, "base64").toString("binary"),
    btoa: (value) => Buffer.from(value, "binary").toString("base64"),
    AbortSignal,
    URL,
    Headers,
    TextEncoder,
    TextDecoder,
    Blob,
    FormData,
    Request,
    Response,
    Uint8Array,
    Array,
    Number,
    String,
    RegExp,
    Error,
    console,
  });
  return module.exports;
}

async function main() {
  const validation = loadTypeScript("lib/validation.ts", {
    "./crypto": {},
  });
  const validOrder = {
    attendeeName: "Test Attendee",
    attendeePhone: "0771234567",
    attendeeEmail: "buyer@example.com",
    categoryId: "cat_std",
    studentRegNo: "TEST-STUDENT-001",
    clerkUserId: "victim-selected-by-client",
  };
  assert.throws(
    () => validation.validateOrderCreatePayload(validOrder),
    (error) => error.status === 401 && error.code === "AUTH_REQUIRED",
  );
  for (const selection of [{ categoryId: 'cat_pos_200' }, { items: [{ categoryId: 'cat_pos_200', quantity: 1 }] }]) {
    assert.throws(() => validation.validateOrderCreatePayload({ ...validOrder, ...selection }, 'user_verified_123'), error => error.code === 'VALIDATION_ERROR');
  }
  assert.equal(
    validation.validateOrderCreatePayload(validOrder, "user_verified_123").clerkUserId,
    "user_verified_123",
  );
  assert.throws(
    () => validation.validateOrderCreatePayload({ ...validOrder, holdToken: "retired" }, "user_verified_123"),
    (error) => error.code === "VALIDATION_ERROR" && Boolean(error.details.seatIds),
  );
  const categoryOnly = validation.validateOrderCreatePayload(
    { ...validOrder, seatIds: undefined, holdToken: undefined }, "user_verified_123",
  );
  assert.equal(categoryOnly.seatIds, undefined);
  assert.equal(categoryOnly.items[0].quantity, 1);
  assert.throws(
    () => validation.validateOrderCreatePayload({ ...validOrder, studentRegNo: undefined }, "user_verified_123"),
    (error) => error.code === "VALIDATION_ERROR" && Boolean(error.details.studentRegNo),
  );
  assert.throws(
    () => validation.validateOrderCreatePayload({ ...validOrder, seatIds: "A-1" }, "user_verified_123"),
    (error) => error.code === "VALIDATION_ERROR" && Boolean(error.details.seatIds),
  );
  assert.throws(
    () => validation.validateOrderCreatePayload({ ...validOrder, seatIds: ["A-1"], quantity: 2 }, "user_verified_123"),
    (error) => error.code === "VALIDATION_ERROR" && Boolean(error.details.seatIds),
  );

  let inventoryCalls = 0;
  const seatsRoute = loadTypeScript("routes/seats.ts", {
    "../lib/crypto": {
      generateCsprngId: () => "generated-hold-token",
      verifyClerkJwt: async (token) => ({
        valid: token === "valid-session",
        userId: token === "valid-session" ? "signed-in-user" : undefined,
      }),
    },
    "../lib/validation": validation,
  });
  const inventoryBinding = {
    idFromName: () => "inventory",
    get: () => ({
      fetch: async () => {
        inventoryCalls++;
        return new Response(JSON.stringify({ success: true, leaseDurationSeconds: 900 }));
      },
    }),
  };
  const seatRouteContext = (authorization) => ({
    request: new Request("https://api.example.invalid/api/seats/lock", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body: JSON.stringify({ seatIds: ["A-1"] }),
    }),
    env: { EVENT_INVENTORY: inventoryBinding, TICKET_HMAC_SECRET: "mock-secret-for-tests" },
    ctx: { waitUntil() {} },
    url: new URL("https://api.example.invalid/api/seats/lock"),
    CORS_HEADERS: {},
    jsonResponse: (data, status = 200) => new Response(JSON.stringify(data), { status }),
  });
  const anonymousSeatLock = await seatsRoute.handleSeatsRoutes(seatRouteContext(null));
  assert.equal(anonymousSeatLock.status, 401);
  assert.equal(inventoryCalls, 0, "anonymous seat lock must not reach inventory");
  const invalidSeatLock = await seatsRoute.handleSeatsRoutes(
    seatRouteContext("Bearer invalid-session"),
  );
  assert.equal(invalidSeatLock.status, 401);
  assert.equal(inventoryCalls, 0, "invalid sessions must not reach inventory");
  const validSeatLock = await seatsRoute.handleSeatsRoutes(
    seatRouteContext("Bearer valid-session"),
  );
  assert.equal(validSeatLock.status, 200);
  assert.equal(inventoryCalls, 1, "authenticated seat lock should reach inventory");

  const signatures = [
    ["image/jpeg", "receipt.jpg", [0xff, 0xd8, 0xff, 0x00]],
    ["image/png", "receipt.png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    ["image/webp", "receipt.webp", [0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]],
  ];
  for (const [mime, filename, signature] of signatures) {
    const file = new File([Uint8Array.from(signature)], filename, { type: mime });
    assert.equal(await validation.detectRasterImageType(file), mime);
  }
  assert.equal(
    await validation.detectRasterImageType(new File(["<svg></svg>"], "receipt.png", { type: "image/png" })),
    null,
  );

  const form = new FormData();
  form.set("orderId", "order_123");
  form.set("slip", new File([Uint8Array.from(signatures[0][2])], "receipt.jpg", { type: "image/jpeg" }));
  assert.equal(validation.validateSlipUploadFormData(form).orderId, "order_123");
  const legacyStudentForm = new FormData();
  legacyStudentForm.set("orderId", "order_123");
  legacyStudentForm.set("slip", new File([Uint8Array.from(signatures[0][2])], "receipt.jpg", { type: "image/jpeg" }));
  legacyStudentForm.set("studentId", new File([Uint8Array.from(signatures[0][2])], "student.jpg", { type: "image/jpeg" }));
  assert.throws(
    () => validation.validateSlipUploadFormData(legacyStudentForm),
    (error) => error.code === "UNSUPPORTED_UPLOAD_FIELD",
  );
  const request = new Request("https://example.invalid/upload", { method: "POST", body: form });
  const parsed = await validation.parseFormDataLimited(request, 1024);
  assert.equal(parsed.get("orderId"), "order_123");

  const oversized = new Request("https://example.invalid/upload", {
    method: "POST",
    headers: { "Content-Type": "multipart/form-data; boundary=test", "Content-Length": "2048" },
    body: "--test--\r\n",
  });
  await assert.rejects(
    validation.parseFormDataLimited(oversized, 1024),
    (error) => error.status === 413,
  );

  const signing = loadTypeScript("lib/crypto.ts");
  const keyPair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: Uint8Array.from([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const publicJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  publicJwk.kid = "test-key";
  globalThis.fetch = async () => new Response(JSON.stringify({ keys: [publicJwk] }), {
    headers: { "Content-Type": "application/json" },
  });
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  async function token(payload) {
    const header = encode({ alg: "RS256", kid: "test-key", typ: "JWT" });
    const body = encode(payload);
    const data = new TextEncoder().encode(`${header}.${body}`);
    const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keyPair.privateKey, data);
    return `${header}.${body}.${Buffer.from(signature).toString("base64url")}`;
  }
  const env = {
    CLERK_JWKS_URL: "https://clerk.example.invalid/jwks",
    CLERK_JWT_ISSUER: "https://clerk.example.invalid",
    CLERK_JWT_AUDIENCE: "viramayak-web",
  };
  const baseClaims = {
    sub: "user_verified_123",
    iss: env.CLERK_JWT_ISSUER,
    aud: env.CLERK_JWT_AUDIENCE,
    exp: Math.floor(Date.now() / 1000) + 300,
  };
  assert.equal((await signing.verifyClerkJwt(await token(baseClaims), env)).valid, true);
  assert.equal((await signing.verifyClerkJwt(await token({ ...baseClaims, exp: undefined }), env)).valid, false);
  assert.equal((await signing.verifyClerkJwt(await token({ ...baseClaims, iss: "https://attacker.invalid" }), env)).valid, false);
  assert.equal((await signing.verifyClerkJwt(await token({ ...baseClaims, aud: "other-app" }), env)).valid, false);

  const gateRoute = loadTypeScript("routes/gate.ts", {
    "../lib/crypto": { constantTimeStringEqual: (a, b) => a === b },
    "../engines/qr-engine": { verifyTicketQrSignature: async () => ({ valid: true }) },
    "../lib/validation": validation,
  });
  let registryReads = 0, admissionBatches = 0;
  const gateRows = Array.from({ length: 100 }, (_, i) => ({
    id: `tkt_${i}`, order_id: 'order-test', category_id: 'cat_std', ticket_token: `token-${i}`,
    order_status: 'APPROVED', is_used: 0,
  }));
  const gateDb = {
    prepare(sql) {
      return {
        bind(...args) { assert.ok(args.length <= 100); return this; },
        async all() { registryReads++; return { results: gateRows }; },
        async first() { return null; },
        async run() { return { success: true }; },
        sql,
      };
    },
    async batch(statements) {
      admissionBatches++;
      statements.forEach((statement) => assert.ok(statement.sql.includes("status = 'APPROVED'")));
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
  const gateContext = (endpoint, payload, pin = 'test-station', client = 'scoped-v1') => ({
    request: new Request(`https://example.invalid/api/gate/${endpoint}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-station-pin': pin, 'X-Gate-Client': client }, body: JSON.stringify(payload),
    }),
    url: new URL(`https://example.invalid/api/gate/${endpoint}`),
    env: { DB: gateDb, GATE_PIN: 'test-station', TICKET_HMAC_SECRET: 'test-only' },
    ctx: { waitUntil() {} },
    jsonResponse: (data, status = 200, headers) => new Response(JSON.stringify(data), { status, headers }),
  });
  assert.equal((await gateRoute.handleGateRoutes(gateContext('query', { action: 5 }))).status, 400);
  assert.equal((await gateRoute.handleGateRoutes(gateContext('query', {}, 'unconfigured'))).status, 401);
  assert.equal((await gateRoute.handleGateRoutes(gateContext('session', {}))).status, 200);
  assert.equal((await gateRoute.handleGateRoutes(gateContext('session', {}, 'unconfigured'))).status, 401);
  const readOnlySession = gateContext('session', {}, 'read-only-sync-pin');
  readOnlySession.env.GATE_SYNC_PIN = 'read-only-sync-pin';
  assert.equal((await gateRoute.handleGateRoutes(readOnlySession)).status, 401, 'a read-only sync credential cannot unlock admissions');
  assert.equal(registryReads, 0, 'station unlock must not read ticket records');
  assert.equal(admissionBatches, 0, 'station unlock must not admit a pass');
  const admissions = gateRows.map((ticket, i) => ({
    isScanned: true, qrPayload: JSON.stringify({ id: ticket.id, t: ticket.ticket_token, s: `test-proof-${i}` }),
    scannedAt: '2026-09-28T12:00:00Z', scannedGate: 'Gate 1',
  }));
  const reconciled = await gateRoute.handleGateRoutes(gateContext('batch-sync', admissions));
  assert.equal((await reconciled.json()).synced_count, 100);
  assert.equal(registryReads, 1);
  assert.equal(admissionBatches, 1);
  assert.equal((await gateRoute.handleGateRoutes(gateContext('batch-sync', [...admissions, admissions[0]]))).status, 400);
  const managedContext = (endpoint, payload, pin = '246813', client) => {
    const context = gateContext(endpoint, payload, pin, client);
    context.env.GATE_PIN_2 = '246813';
    return context;
  };
  const managedSession = await gateRoute.handleGateRoutes(managedContext('session', {}));
  assert.equal(managedSession.headers.get('X-Gate-Id'), 'gate-2');
  assert.equal((await gateRoute.handleGateRoutes(managedContext('session', {}, '246813', ''))).status, 426);
  assert.equal((await gateRoute.handleGateRoutes(managedContext('session', {}, 'test-station'))).status, 401);
  const wrongGate = await gateRoute.handleGateRoutes(managedContext('batch-sync', [
    { ...admissions[0], scannedGate: 'gate-1' },
  ]));
  assert.equal((await wrongGate.json()).conflicts[0].reason, 'GATE_MISMATCH');
  assert.equal(admissionBatches, 1, 'cross-gate sync must not write admissions');
  const sameGate = await gateRoute.handleGateRoutes(managedContext('batch-sync', [
    { ...admissions[0], scannedGate: 'gate-2' },
  ]));
  assert.equal((await sameGate.json()).synced_count, 1);
  process.stdout.write("Booking ownership, seat holds, uploads, JWT claims, gate input and bounded batch reconciliation passed.\n");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
