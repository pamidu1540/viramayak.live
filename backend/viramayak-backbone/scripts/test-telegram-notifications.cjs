// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

// Synthetic credentials only; all HTTP calls below are mocked.
const token = `${123456789}:${"A".repeat(35)}`;
const env = {
  TELEGRAM_NOTIFICATIONS_ENABLED: "true",
  TELEGRAM_BOT_TOKEN: token,
  TELEGRAM_CHAT_ID: `-${100000000001}`,
};
const notice = {
  orderId: "ord_fixture",
  referenceCode: "VMK-FIXTURE",
  quantity: 3,
  amountDue: 3000,
  receiptReplaced: false,
};
const output = ts.transpileModule(
  fs.readFileSync(path.join(__dirname, "../src/lib/telegram.ts"), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;

function load(fetch, timeout = false) {
  const module = { exports: {} };
  const logs = [];
  vm.runInNewContext(output, {
    module,
    exports: module.exports,
    require: () => ({ reportErrorToHoneybadger() {} }),
    Response,
    TextDecoder,
    AbortController,
    Intl,
    fetch,
    setTimeout(callback) {
      if (timeout) callback();
      return 1;
    },
    clearTimeout() {},
    console: { info: (...args) => logs.push(args), warn: (...args) => logs.push(args) },
  });
  return { ...module.exports, logs };
}

async function main() {
  const calls = [];
  const valid = load(async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }));
  });
  assert.equal((await valid.deliverPendingOrderNotification({}, notice)).status, "DISABLED");
  assert.equal(
    (await valid.deliverPendingOrderNotification({ ...env, TELEGRAM_BOT_TOKEN: "" }, notice))
      .reason,
    "CONFIGURATION",
  );
  assert.equal(
    (await valid.deliverPendingOrderNotification({ ...env, TELEGRAM_CHAT_ID: "42" }, notice))
      .reason,
    "CONFIGURATION",
  );
  assert.equal(
    (await valid.deliverPendingOrderNotification(env, { ...notice, quantity: 0 })).reason,
    "INVALID_ORDER",
  );
  assert.equal(calls.length, 0);

  const sent = await valid.deliverPendingOrderNotification(env, notice);
  assert.equal(sent.status, "SENT");
  assert.equal(sent.messageId, 42);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.redirect, "manual");
  assert.equal(body.chat_id, env.TELEGRAM_CHAT_ID);
  assert.match(body.text, /NEW ORDER — AWAITING VERIFICATION/);
  assert.match(body.text, /Tickets: 3/);
  assert.match(body.text, /Amount: LKR 3,000\.00/);
  assert.equal(body.reply_markup, undefined);
  assert.equal(body.parse_mode, undefined);
  assert.equal(body.text.includes(token), false);
  await valid.deliverPendingOrderNotification(env, { ...notice, receiptReplaced: true });
  assert.match(JSON.parse(calls[1].init.body).text, /RECEIPT UPDATED/);

  for (const status of [429, 500]) {
    let edits = 0;
    const uncertain = load(async () => { edits++; return Response.json({ ok:false },{status}); });
    assert.equal((await uncertain.deliverPendingOrderNotification(env,{...notice,receiptReplaced:true,messageId:42})).status,'FAILED');
    assert.equal(edits,1,'a temporary edit failure must not create a second message');
  }
  let fallbackCalls=0;
  const gone=load(async()=>{fallbackCalls++;return fallbackCalls===1?Response.json({ok:false,description:'Bad Request: message to edit not found'},{status:400}):Response.json({ok:true,result:{message_id:43}});});
  assert.equal((await gone.deliverPendingOrderNotification(env,{...notice,receiptReplaced:true,messageId:42})).messageId,43);
  assert.equal(fallbackCalls,2,'a confirmed deleted message may be replaced');

  const limited = load(async () => new Response("private response", { status: 429 }));
  assert.equal((await limited.deliverPendingOrderNotification(env, notice)).httpStatus, 429);
  const redirected = load(
    async () =>
      new Response(null, { status: 302, headers: { Location: "https://fixture.invalid/" } }),
  );
  assert.equal((await redirected.deliverPendingOrderNotification(env, notice)).httpStatus, 302);
  const rejected = load(async () => new Response(JSON.stringify({ ok: false })));
  assert.equal(
    (await rejected.deliverPendingOrderNotification(env, notice)).reason,
    "API_REJECTED",
  );
  const oversized = load(async () => new Response("x".repeat(32 * 1024 + 1)));
  assert.equal((await oversized.deliverPendingOrderNotification(env, notice)).status, "FAILED");
  const malformed = load(async () => new Response("not-json"));
  assert.equal((await malformed.deliverPendingOrderNotification(env, notice)).status, "FAILED");

  const timedOut = load(async () => {
    throw new Error("synthetic timeout");
  }, true);
  assert.equal((await timedOut.deliverPendingOrderNotification(env, notice)).reason, "TIMEOUT");
  const failed = load(async () => {
    throw new Error(`Synthetic error containing ${token}`);
  });
  const work = [];
  failed.schedulePendingOrderNotification(
    env,
    { waitUntil: (promise) => work.push(promise) },
    notice,
  );
  await Promise.all(work);
  assert.equal(work.length, 1);
  assert.equal(JSON.stringify(failed.logs).includes(token), false);
  assert.equal(JSON.stringify(failed.logs).includes(env.TELEGRAM_CHAT_ID), false);
  assert.equal(failed.logs[0][0].status, "FAILED");
  assert.doesNotThrow(() =>
    failed.schedulePendingOrderNotification(
      env,
      {
        waitUntil() {
          throw new Error("Synthetic context failure");
        },
      },
      notice,
    ),
  );
  await new Promise((resolve) => setImmediate(resolve));
  console.log(
    "Telegram notifications passed: opt-in, configuration, safe text, reupload, HTTP rejection, bounded response, timeout, background failure and credential redaction. No live message sent.",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
