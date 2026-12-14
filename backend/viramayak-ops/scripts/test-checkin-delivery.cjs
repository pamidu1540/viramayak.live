// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function load(fetch) {
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "../src/lib/honeybadger.ts"), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const module = { exports: {} };
  const logs = [], delays = [], signals = [], timeouts = [];
  vm.runInNewContext(source, {
    module, exports: module.exports, require: () => ({ default: {} }),
    fetch, URL, Error,
    console: {
      info(...args) { logs.push(args); },
      warn(...args) { logs.push(args); },
    },
    AbortSignal: { timeout(ms) {
      timeouts.push(ms);
      const signal = new AbortController().signal;
      signals.push(signal);
      return signal;
    } },
    setTimeout(resolve, ms) { delays.push(ms); resolve(); },
  });
  return { ping: module.exports.pingHoneybadgerCheckIn, logs, delays, signals, timeouts };
}

async function main() {
  const id = "test-only-checkin";
  const requests = [], responses = [];
  const recovered = load(async (url, options) => {
    requests.push({ url, options });
    if (requests.length === 1) {
      const error = new Error(`Timeout at https://api.honeybadger.io/v1/check_in/${id}`);
      error.name = "TimeoutError";
      throw error;
    }
    const response = new Response("unused", { status: requests.length === 2 ? 503 : 200 });
    responses.push(response);
    return response;
  });
  await recovered.ping(id, { status: "error", duration: 1234 });
  assert.equal(requests.length, 3, "retry a timeout and a temporary HTTP failure");
  assert.ok(requests.every(({ options }) => options.method === "POST"));
  assert.ok(requests.every(({ options }) => options.body === requests[0].options.body));
  assert.equal(JSON.parse(requests[2].options.body).check_in.status, "error", "retain the real job result");
  assert.ok(responses.every((response) => response.bodyUsed), "release response bodies before retrying");
  assert.deepEqual(recovered.timeouts, [10000, 10000, 10000]);
  assert.equal(new Set(recovered.signals).size, 3, "each attempt needs a fresh timeout signal");
  assert.ok(recovered.delays[1] > recovered.delays[0], "increase the backoff");
  assert.ok(recovered.logs.some(([event]) => event === "[HONEYBADGER_CHECKIN_DELIVERED]"));
  assert.ok(!JSON.stringify(recovered.logs).includes(id), "never log the check-in credential");

  let permanentCalls = 0;
  const permanent = load(async () => { permanentCalls++; return new Response("bad credential", { status: 403 }); });
  await permanent.ping(id);
  assert.equal(permanentCalls, 1, "do not retry authentication/configuration failures");

  let failedCalls = 0;
  const failed = load(async () => { failedCalls++; throw new Error(`Network failure at /check_in/${id}`); });
  await failed.ping(id);
  assert.equal(failedCalls, 3, "bound retries and do not reject the cron handler");
  assert.ok(failed.logs.some(([event]) => event === "[HONEYBADGER_CHECKIN_FAILED]"));
  assert.ok(!failed.logs.some(([event]) => event === "[HONEYBADGER_CHECKIN_DELIVERED]"));
  assert.ok(!JSON.stringify(failed.logs).includes(id));

  let getCalls = 0;
  const simple = load(async (_url, options) => {
    getCalls++;
    assert.equal(options.method, "GET");
    return new Response(null, { status: getCalls === 1 ? 429 : 200 });
  });
  await simple.ping("   ");
  assert.equal(getCalls, 0);
  await simple.ping(id);
  assert.equal(getCalls, 2, "retry throttled check-ins");
  console.log("Check-in delivery tests passed: recovery, bounded retries, payload preservation and credential-safe logs.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
