// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { Miniflare, convertV4MiniflareOptions } = require("miniflare");

async function main() {
  const source = fs.readFileSync(path.join(__dirname, "../src/lib/telegram.ts"), "utf8");
  const script = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText.replace(/import \{ reportErrorToHoneybadger \} from "\.\/honeybadger";/, 'const reportErrorToHoneybadger = () => {};');
  let calls = 0;
  let outboundStatus = 200;
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      compatibilityDate: "2026-09-07",
      compatibilityFlags: ["nodejs_compat"],
      script:
        script +
        `\nexport default { async fetch() {
      return Response.json(await deliverPendingOrderNotification({
        TELEGRAM_NOTIFICATIONS_ENABLED: 'true',
        TELEGRAM_BOT_TOKEN: '123456789:' + 'A'.repeat(35),
        TELEGRAM_CHAT_ID: '-100000000001'
      }, {orderId:'ord_fixture', referenceCode:'VMK-FIXTURE', quantity:2, amountDue:2000, receiptReplaced:false}));
    }};`,
      outboundService: async (request) => {
        calls++;
        const payload = await request.json();
        assert.equal(payload.chat_id, "-100000000001");
        assert.match(payload.text, /Tickets: 2/);
        if (outboundStatus === 302)
          return new Response(null, {
            status: 302,
            headers: { Location: "https://fixture.invalid/redirect" },
          });
        return Response.json({ ok: true, result: { message_id: 42 } });
      },
    }),
  );
  try {
    const response = await mf.dispatchFetch("https://fixture.invalid/");
    const result = await response.json();
    assert.equal(result.status, "SENT", JSON.stringify(result));
    assert.equal(result.messageId, 42);
    assert.equal(calls, 1);
    outboundStatus = 302;
    const redirected = await (await mf.dispatchFetch("https://fixture.invalid/")).json();
    assert.equal(redirected.status, "FAILED");
    assert.equal(redirected.reason, "API_REJECTED");
    assert.equal(redirected.httpStatus, 302);
    assert.equal(calls, 2, "a redirect must not trigger another outbound request");
    console.log(
      "Telegram actual Workers runtime: direct delivery and redirect rejection passed through a mocked outbound service. No live message sent.",
    );
  } finally {
    await mf.dispose();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
