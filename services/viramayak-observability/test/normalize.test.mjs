// SPDX-License-Identifier: MPL-2.0
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeTailException, normalizeTailLog, safeResendRecord, verifySvixSignature } from "../src/normalize.mjs";
import worker, { buildAnalyticsQuery, collectCloudflareMetrics, collectMetrics, flushTail } from "../src/index.mjs";

test("health reports configuration without exposing credentials", async () => {
  const request = new Request("https://telemetry.example/health");
  assert.equal((await worker.fetch(request, {})).status, 503);
  const response = await worker.fetch(request, { DATADOG_API_KEY: "private", CLOUDFLARE_ANALYTICS_TOKEN: "private", RESEND_WEBHOOK_SECRET: "private" });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { status: "ready" });
});

test("collector sends a current heartbeat even when analytics has no activity", async () => {
  const originalFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, options) => {
    if (String(url).includes("cloudflare.com")) return Response.json({ data: { viewer: { accounts: [{}] } } });
    sent.push(JSON.parse(options.body));
    return new Response(null, { status: 202 });
  };
  try {
    await collectCloudflareMetrics({ DATADOG_API_KEY: "test", CLOUDFLARE_ANALYTICS_TOKEN: "test", CLOUDFLARE_ACCOUNT_ID: "account" });
  } finally { globalThis.fetch = originalFetch; }
  const heartbeat = sent[0].series[0];
  assert.equal(heartbeat.metric, "viramayak.telemetry.collector_success");
  assert.equal(heartbeat.points[0].value, 1);
  assert.ok(Math.abs(heartbeat.points[0].timestamp - Date.now() / 1000) < 5);
});

test("exception classification exposes categories and strips private details", () => {
  const record = normalizeTailException({ scriptName: "ticket-summary-portal" }, { message: "D1_ERROR SQLITE_NOMEM private-customer" });
  assert.equal(record.error_type, "d1");
  assert.doesNotMatch(JSON.stringify(record), /private-customer/);
});

test("Telegram failures retain delivery status without recipient or order details", () => {
  assert.deepEqual(normalizeTailLog({ scriptName: "viramayak-backbone" }, { message: JSON.stringify({ event: "telegram_order_notification", status: "FAILED", order_id: "private", chat_id: "private" }) }), {
    event: "telegram_order_notification", service: "viramayak-backbone", env: "production", delivery_status: "FAILED",
  });
});

test("tail log export strips order IDs, paths, amounts, and customer data", () => {
  const log = { message: JSON.stringify({
    event: "pos_sale_committed",
    service: "viramayak-ops",
    order_id: "private-order-id",
    payment_method: "cash",
    amount: 900000,
    tickets: 3,
  }) };
  const normalized = normalizeTailLog({ scriptName: "viramayak-ops" }, log);
  assert.deepEqual(normalized, {
    event: "pos_sale_committed",
    service: "viramayak-ops",
    env: "production",
    payment_method: "cash",
    tickets: 3,
  });
});

test("free-form and unapproved application messages are discarded", () => {
  assert.equal(normalizeTailLog({ scriptName: "viramayak-backbone" }, { message: "email sent to person@example.com" }), null);
  assert.equal(normalizeTailLog({ scriptName: "unknown-worker" }, { message: JSON.stringify({ event: "http_request", method: "GET", status: 200, duration_ms: 4 }) }), null);
});

test("known outbox failures export only the safe event and action category", () => {
  const normalized = normalizeTailLog({ scriptName: "viramayak-ops" }, { message: ["[OUTBOX_ACTION_FAILED]", { eventId: "private-id", action: "email", customer: "private" }] });
  assert.deepEqual(normalized, { event: "outbox_action_failed", service: "viramayak-ops", env: "production", action: "email" });
  assert.equal(normalizeTailLog({ scriptName: "viramayak-ops" }, { message: ["[OUTBOX_ACTION_FAILED]", { action: "customer_payload" }] }).action, undefined);
});

test("request logs omit route paths and request identifiers", () => {
  const normalized = normalizeTailLog({ scriptName: "viramayak-backbone" }, { message: JSON.stringify({
    event: "http_request", method: "GET", path: "/api/private/booking/secret", status: 200, duration_ms: 12,
    ray_id: "private-ray-id", customer_email: "person@example.com",
  }) });
  assert.deepEqual(normalized, { event: "http_request", service: "viramayak-backbone", env: "production", method: "GET", http_status: 200, duration_ms: 12 });
  assert.deepEqual(normalizeTailLog({ scriptName: "viramayak-backbone" }, { message: [JSON.stringify({ event: "http_request", method: "POST", status: 201, duration_ms: 9 })] }), {
    event: "http_request", service: "viramayak-backbone", env: "production", method: "POST", http_status: 201, duration_ms: 9,
  });
});

test("Resend receiver forwards only delivery lifecycle event names", () => {
  assert.deepEqual(safeResendRecord({ type: "email.delivered", created_at: "2026-10-24T00:00:00.000Z", data: { to: ["person@example.com"], subject: "private" } }), {
    type: "email.delivered", service: "resend", env: "production", timestamp: "2026-10-24T00:00:00.000Z",
  });
  assert.equal(safeResendRecord({ type: "email.received", data: { body: "private" } }), null);
  assert.equal(safeResendRecord({ type: "contact.updated" }), null);
});

test("Svix HMAC verification accepts a valid signature and rejects stale payloads", async () => {
  const secretBytes = new Uint8Array(32).fill(7);
  const secret = `whsec_${btoa(String.fromCharCode(...secretBytes))}`;
  const rawBody = '{"type":"email.delivered"}';
  const id = "msg_123";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const key = await crypto.subtle.importKey("raw", secretBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${timestamp}.${rawBody}`));
  const signature = btoa(String.fromCharCode(...new Uint8Array(signed)));
  assert.equal(await verifySvixSignature({ secret, id, timestamp, signatures: `v1,${signature}`, rawBody }), true);
  assert.equal(await verifySvixSignature({ secret, id, timestamp: "1", signatures: `v1,${signature}`, rawBody }), false);
});

test("Cloudflare analytics mapping uses verified units and never fabricates missing queue or R2 zeroes", () => {
  const series = collectMetrics({ viewer: { accounts: [{
    d1: [{ sum: { rowsRead: 22, rowsWritten: 4 }, quantiles: { queryBatchTimeMsP95: 6.5 } }],
    workerStatuses: [
      { dimensions: { scriptName: "viramayak-backbone", status: "success" }, sum: { requests: 10, errors: 0 } },
      { dimensions: { scriptName: "viramayak-ops", status: "internalError" }, sum: { requests: 1, errors: 1 } },
    ],
    workers: [
      { dimensions: { scriptName: "viramayak-backbone" }, quantiles: { cpuTimeP95: 7000, wallTimeP95: 150000 } },
      { dimensions: { scriptName: "viramayak-ops" }, quantiles: { cpuTimeP95: 2500, wallTimeP95: 210000 } },
    ],
    queue: [],
    dlq: [],
    r2: [],
  }] } }, 1_798_000_000);
  const metricByName = (name) => series.filter((item) => item.metric === name);
  assert.equal(metricByName("viramayak.d1.rows_read")[0].points[0].value, 22);
  assert.equal(metricByName("viramayak.worker.cpu_p95_ms")[0].points[0].value, 7);
  assert.equal(metricByName("viramayak.worker.wall_p95_ms")[0].points[0].value, 150);
  assert.ok(metricByName("viramayak.worker.requests").some((item) => item.tags.includes("outcome:exception")));
  assert.equal(metricByName("viramayak.queue.backlog").length, 0);
  assert.equal(metricByName("viramayak.r2.operations").length, 0);
});

test("analytics query is limited to the production Worker, D1, queue, and slip bucket datasets", () => {
  const query = buildAnalyticsQuery({
    CLOUDFLARE_ACCOUNT_ID: "account",
    VIRAMAYAK_D1_DATABASE_ID: "db",
    VIRAMAYAK_QUEUE_ID: "queue",
    VIRAMAYAK_DLQ_ID: "dlq",
    VIRAMAYAK_R2_BUCKET: "slips",
  }, "2026-10-24T10:00:00Z", "2026-10-24T10:05:00Z");
  assert.match(query, /d1AnalyticsAdaptiveGroups/);
  assert.match(query, /workersInvocationsAdaptive/);
  assert.match(query, /workerStatuses:/);
  assert.match(query, /datetime_lt: "2026-10-24T10:05:00Z"/);
  assert.match(query, /queueBacklogAdaptiveGroups/);
  assert.match(query, /r2OperationsAdaptiveGroups/);
  assert.doesNotMatch(query, /objectName|email|customer|order_id/i);
});

test("tail delivery sends allowlisted structured fields only and does not duplicate metrics", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), body: JSON.parse(options.body) });
    return new Response(null, { status: 202 });
  };
  try {
    await flushTail([{
      scriptName: "viramayak-backbone",
      outcome: "exception",
      cpuTime: 4,
      wallTime: 80,
      logs: [{ message: JSON.stringify({ event: "http_request", method: "GET", path: "/private/secret", status: 500, duration_ms: 8, ray_id: "private", email: "person@example.com" }) }],
      exceptions: [{ name: "Error", message: "customer secret", stack: "private stack" }],
    }], { DATADOG_API_KEY: "unit-test-key" });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /http-intake\.logs\.us5\.datadoghq\.com/);
  assert.equal(requests[0].body.length, 2);
  const content = JSON.stringify(requests[0].body);
  assert.doesNotMatch(content, /private\/secret|private stack|customer secret|person@example\.com|private"/);
  assert.match(content, /http_status/);
  assert.match(content, /worker_exception/);
});
