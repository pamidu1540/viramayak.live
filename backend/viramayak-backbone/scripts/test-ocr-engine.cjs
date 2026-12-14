// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const source = fs.readFileSync(path.resolve(__dirname, "../src/lib/ocr.ts"), "utf8");
const output = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const ocrModule = { exports: {} };
vm.runInNewContext(output, {
  module: ocrModule,
  exports: ocrModule.exports,
  require: (id) => (id === "./honeybadger" ? { reportErrorToHoneybadger() {} } : require(id)),
  Buffer,
  Uint8Array,
  TextEncoder,
  TextDecoder,
  AbortSignal,
  setTimeout,
  clearTimeout,
  btoa: (value) => Buffer.from(value, "binary").toString("base64"),
  fetch: (...args) => globalThis.fetch(...args),
  console: { info() {}, warn() {}, error() {} },
  JSON,
  Set,
  String,
  Number,
  Error,
  SyntaxError,
});
const { runGeminiVisionOcr } = ocrModule.exports;
const image = Uint8Array.from([0xff, 0xd8, 0xff]).buffer;
const successResponse = () =>
  new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  is_payment_receipt: true,
                  amount: 1500,
                  booking_reference: "VMK7B9A",
                  confidence: "HIGH",
                }),
              },
            ],
          },
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );

async function main() {
  let requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return successResponse();
  };
  const result = await runGeminiVisionOcr("secret-test-key", "bank_slip", image, "image/jpeg");
  assert.equal(result.is_payment_receipt, true);
  assert.equal(result.amount, 1500);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url.includes("secret-test-key"), false);
  assert.equal(new Headers(requests[0].init.headers).get("x-goog-api-key"), "secret-test-key");

  requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    return requests.length === 1 ? new Response("temporary", { status: 503 }) : successResponse();
  };
  const retried = await runGeminiVisionOcr("secret-test-key", "bank_slip", image, "image/jpeg");
  assert.equal(retried.fallback, false);
  assert.equal(requests.length, 2);
  assert.match(requests[1].url, /gemini-3\.5-flash-lite/);

  requests = [];
  globalThis.fetch = async () => {
    requests.push(true);
    return new Response("unauthorized", { status: 401 });
  };
  const rejectedKey = await runGeminiVisionOcr("invalid-key", "bank_slip", image, "image/jpeg");
  assert.equal(rejectedKey.fallback, true);
  assert.equal(rejectedKey.retryable, false);
  assert.equal(rejectedKey.is_payment_receipt, false);
  assert.equal(requests.length, 1, "non-retryable 401 must stop model fallback");

  globalThis.fetch = async () => new Response('busy', { status: 503 });
  const busy = await runGeminiVisionOcr('test-key', 'bank_slip', image);
  assert.equal(busy.retryable, true, 'overload must remain eligible for durable retries');
  globalThis.fetch = async () => { throw new Error('Synthetic timeout'); };
  const timeout = await runGeminiVisionOcr('test-key', 'bank_slip', image);
  assert.equal(timeout.retryable, true, 'timeouts must remain eligible for durable retries');

  const missingKey = await runGeminiVisionOcr(undefined, "bank_slip", image, "image/jpeg");
  assert.equal(missingKey.fallback, true);
  assert.equal(missingKey.is_payment_receipt, false);
  await assert.rejects(
    runGeminiVisionOcr("key", "bank_slip", image, "image/svg+xml"),
    /Please choose a JPG, PNG, or WebP receipt image|Unsupported OCR image type/,
  );
  await assert.rejects(
    runGeminiVisionOcr("key", "bank_slip", new ArrayBuffer(8 * 1024 * 1024 + 1), "image/jpeg"),
    /8 M[iB|B]/,
  );

  process.stdout.write(
    "OCR API-key handling, transient retry, non-retryable error, fallback, and input limits passed.\n",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
