// SPDX-License-Identifier: MPL-2.0
import {
  normalizeTailException,
  normalizeTailLog,
  safeResendRecord,
  serviceForScript,
  verifySvixSignature,
} from "./normalize.mjs";

const METRICS_URL = "https://api.us5.datadoghq.com/api/v2/series";
const LOGS_URL = "https://http-intake.logs.us5.datadoghq.com/api/v2/logs";
const CLOUDFLARE_ANALYTICS_TIMEOUT_MS = 25_000;
const CLOUDFLARE_ANALYTICS_ATTEMPTS = 2;
const ALLOWED_SCRIPTS = new Set(["viramayak-backbone", "viramayak-ops", "ticket-summary-portal"]);
const STATUS_OUTCOME = Object.freeze({
  success: "ok",
  clientdisconnected: "canceled",
  canceled: "canceled",
  scriptexception: "exception",
  scriptthrewexception: "exception",
  exceededresources: "exception",
  exceededcpu: "exception",
  internalerror: "exception",
  error: "exception",
});

function datadogHeaders(env) {
  if (!env.DATADOG_API_KEY) throw new Error("Datadog export is not configured");
  return {
    "DD-API-KEY": env.DATADOG_API_KEY,
    "Content-Type": "application/json",
    "Accept": "application/json",
  };
}

async function postDatadog(url, env, payload, signal) {
  const response = await fetch(url, {
    method: "POST",
    headers: datadogHeaders(env),
    body: JSON.stringify(payload),
    signal,
  });
  if (!response.ok) throw new Error(`Datadog intake rejected telemetry (${response.status})`);
}

async function flushTail(events, env) {
  if (!env.DATADOG_API_KEY || !events.length) return;
  const allowed = events.filter((item) => ALLOWED_SCRIPTS.has(item.scriptName));
  if (!allowed.length) return;

  const logs = [];
  for (const item of allowed) {
    const service = serviceForScript(item.scriptName);
    for (const entry of item.logs || []) {
      const record = normalizeTailLog(item, entry);
      if (record) logs.push({
        ...record,
        message: record.event,
        service,
        ddsource: "cloudflare",
        status: record.event === "worker_exception"
          || /(?:failure|failed)$/.test(record.event)
          || record.delivery_status === "FAILED"
          || (record.http_status && record.http_status >= 500)
          ? "error"
          : "info",
        ddtags: "env:production",
      });
    }
    for (const exception of item.exceptions || []) {
      const record = normalizeTailException(item, exception);
      if (record) logs.push({ ...record, message: record.event, service, ddsource: "cloudflare", status: "error", ddtags: "env:production" });
    }
  }

  const signal = AbortSignal.timeout(10_000);
  const requests = [];
  if (logs.length) requests.push(postDatadog(LOGS_URL, env, logs.slice(0, 1000), signal));
  await Promise.all(requests);
}

function queryWindow(now = new Date()) {
  const end = Math.floor(now.getTime() / 300_000) * 300_000 - 600_000;
  const format = (time) => new Date(time).toISOString().replace(".000Z", "Z");
  return { start: format(end - 300_000), end: format(end), timestamp: Math.floor(end / 1000) };
}

function valueOrZero(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function toSeries(name, value, timestamp, tags, type = 3, interval) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue) || numericValue < 0) return null;
  return { metric: name, points: [{ timestamp, value: numericValue }], type, ...(interval ? { interval } : {}), tags };
}

function buildAnalyticsQuery(env, since, until) {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID;
  const databaseId = env.VIRAMAYAK_D1_DATABASE_ID;
  const queueId = env.VIRAMAYAK_QUEUE_ID;
  const dlqId = env.VIRAMAYAK_DLQ_ID;
  const bucket = env.VIRAMAYAK_R2_BUCKET;
  const scriptNames = ["viramayak-backbone", "viramayak-ops", "ticket-summary-portal"];
  return `query ViramayakTelemetry {
    viewer {
      accounts(filter: { accountTag: "${accountId}" }) {
        d1: d1AnalyticsAdaptiveGroups(filter: { databaseId: "${databaseId}", datetime_geq: "${since}", datetime_lt: "${until}" }, limit: 100) {
          sum { rowsRead rowsWritten }
          quantiles { queryBatchTimeMsP95 }
        }
        workerStatuses: workersInvocationsAdaptive(filter: { scriptName_in: [${scriptNames.map((name) => `"${name}"`).join(",")}], datetime_geq: "${since}", datetime_lt: "${until}" }, limit: 100) {
          dimensions { scriptName status }
          sum { requests errors }
        }
        workers: workersInvocationsAdaptive(filter: { scriptName_in: [${scriptNames.map((name) => `"${name}"`).join(",")}], datetime_geq: "${since}", datetime_lt: "${until}" }, limit: 100) {
          dimensions { scriptName }
          sum { requests }
          quantiles { cpuTimeP95 wallTimeP95 }
        }
        queue: queueBacklogAdaptiveGroups(filter: { queueId: "${queueId}", datetime_geq: "${since}", datetime_lt: "${until}" }, limit: 100) {
          dimensions { datetime }
          avg { messages }
        }
        dlq: queueBacklogAdaptiveGroups(filter: { queueId: "${dlqId}", datetime_geq: "${since}", datetime_lt: "${until}" }, limit: 100) {
          dimensions { datetime }
          avg { messages }
        }
        r2: r2OperationsAdaptiveGroups(filter: { bucketName: "${bucket}", datetime_geq: "${since}", datetime_lt: "${until}" }, limit: 100) {
          dimensions { actionType actionStatus }
          sum { requests }
        }
      }
    }
  }`;
}

function collectMetrics(data, timestamp) {
  const account = data?.viewer?.accounts?.[0];
  if (!account) throw new Error("Cloudflare analytics returned no account data");
  const series = [];
  const oneSum = (groups, key) => (groups || []).reduce((sum, group) => sum + valueOrZero(group?.sum?.[key]), 0);

  if (account.d1?.length) {
    const d1RowsRead = oneSum(account.d1, "rowsRead");
    const d1RowsWritten = oneSum(account.d1, "rowsWritten");
    const d1QueryP95 = Math.max(0, ...account.d1.map((group) => valueOrZero(group?.quantiles?.queryBatchTimeMsP95)));
    series.push(toSeries("viramayak.d1.rows_read", d1RowsRead, timestamp, ["env:production", "database:viramayak-db"], 1, 300));
    series.push(toSeries("viramayak.d1.rows_written", d1RowsWritten, timestamp, ["env:production", "database:viramayak-db"], 1, 300));
    series.push(toSeries("viramayak.d1.query_p95_ms", d1QueryP95, timestamp, ["env:production", "database:viramayak-db"]));
  }

  const workerOutcomes = new Map();
  for (const row of account.workerStatuses || []) {
    const service = serviceForScript(row?.dimensions?.scriptName);
    if (!service) continue;
    const requests = valueOrZero(row?.sum?.requests);
    const errors = valueOrZero(row?.sum?.errors);
    const rawStatus = String(row?.dimensions?.status || "unknown").toLowerCase().replace(/[_\s-]/g, "");
    const outcome = errors > 0 ? "exception" : STATUS_OUTCOME[rawStatus] || "other";
    const tags = [`service:${service}`, "env:production", `outcome:${outcome}`];
    if (!workerOutcomes.has(service)) workerOutcomes.set(service, new Set());
    workerOutcomes.get(service).add(outcome);
    if (requests) series.push(toSeries("viramayak.worker.requests", requests, timestamp, tags, 1, 300));
    if (errors) series.push(toSeries("viramayak.worker.errors", errors, timestamp, [`service:${service}`, "env:production"], 1, 300));
  }
  for (const row of account.workers || []) {
    const service = serviceForScript(row?.dimensions?.scriptName);
    if (!service) continue;
    const cpuUs = valueOrZero(row?.quantiles?.cpuTimeP95);
    const wallUs = valueOrZero(row?.quantiles?.wallTimeP95);
    if (cpuUs) series.push(toSeries("viramayak.worker.cpu_p95_ms", cpuUs / 1000, timestamp, [`service:${service}`, "env:production"]));
    if (wallUs) series.push(toSeries("viramayak.worker.wall_p95_ms", wallUs / 1000, timestamp, [`service:${service}`, "env:production"]));
  }
  for (const [service, outcomes] of workerOutcomes) {
    for (const outcome of ["ok", "exception", "canceled"]) {
      if (!outcomes.has(outcome)) {
        series.push(toSeries("viramayak.worker.requests", 0, timestamp, [`service:${service}`, "env:production", `outcome:${outcome}`], 1, 300));
      }
    }
  }

  for (const [groups, queue] of [[account.queue, "viramayak-tasks"], [account.dlq, "viramayak-tasks-dlq"]]) {
    if (groups?.length) {
      const latest = groups.reduce((best, group) => {
        const at = Date.parse(group?.dimensions?.datetime || "");
        return !best || at > best.at ? { at, group } : best;
      }, null);
      const backlog = latest ? valueOrZero(latest.group?.avg?.messages) : null;
      if (backlog !== null) series.push(toSeries("viramayak.queue.backlog", backlog, timestamp, ["env:production", `queue:${queue}`]));
    }
  }

  const r2Counts = new Map();
  for (const row of account.r2 || []) {
    const action = String(row?.dimensions?.actionType || "").toLowerCase();
    const status = String(row?.dimensions?.actionStatus || "").toLowerCase();
    const operation = /get|head|list|read|range/.test(action) ? "read" : /put|delete|write|multipart|upload|copy/.test(action) ? "write" : "other";
    const metricOperation = status === "success" ? operation : "error";
    const key = `${metricOperation}|${status}`;
    r2Counts.set(key, (r2Counts.get(key) || 0) + valueOrZero(row?.sum?.requests));
  }
  for (const [key, count] of r2Counts) {
    const [operation, status] = key.split("|");
    if (!["read", "write", "error"].includes(operation)) continue;
    series.push(toSeries("viramayak.r2.operations", count, timestamp, ["env:production", "bucket:viramayak-slips", `operation:${operation}`, `status:${status || "unknown"}`], 1, 300));
  }

  return series.filter(Boolean);
}

async function collectCloudflareMetrics(env) {
  if (!env.CLOUDFLARE_ANALYTICS_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) {
    throw new Error("Cloudflare analytics export is not configured");
  }
  const window = queryWindow();
  const query = buildAnalyticsQuery(env, window.start, window.end);
  let stage = "cloudflare_graphql";
  try {
    let envelope;
    for (let attempt = 1; attempt <= CLOUDFLARE_ANALYTICS_ATTEMPTS; attempt++) {
      try {
        const analyticsResponse = await fetch("https://api.cloudflare.com/client/v4/graphql", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.CLOUDFLARE_ANALYTICS_TOKEN}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ query }),
          signal: AbortSignal.timeout(CLOUDFLARE_ANALYTICS_TIMEOUT_MS),
        });
        if (!analyticsResponse.ok) {
          const error = new Error(`Cloudflare Analytics rejected telemetry (${analyticsResponse.status})`);
          if (attempt < CLOUDFLARE_ANALYTICS_ATTEMPTS && (analyticsResponse.status === 429 || analyticsResponse.status >= 500)) throw error;
          throw error;
        }
        envelope = await analyticsResponse.json();
        if (envelope.errors?.length) {
          const error = new Error("Cloudflare Analytics query failed");
          if (attempt < CLOUDFLARE_ANALYTICS_ATTEMPTS) throw error;
          throw error;
        }
        break;
      } catch (error) {
        const retryable = error?.name === "TimeoutError" || error?.name === "TypeError"
          || /Cloudflare Analytics rejected telemetry \((?:429|5\d\d)\)/.test(error?.message || "")
          || error?.message === "Cloudflare Analytics query failed";
        if (attempt >= CLOUDFLARE_ANALYTICS_ATTEMPTS || !retryable) throw error;
        console.warn(JSON.stringify({
          event: "telemetry_analytics_query_retry",
          stage,
          attempt,
          category: error?.name || "Error",
        }));
        await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
      }
    }

    stage = "metric_mapping";
    const series = collectMetrics(envelope.data, window.timestamp);
    series.push(toSeries("viramayak.telemetry.collector_success", 1, Math.floor(Date.now() / 1000), ["env:production", "service:viramayak-observability"]));
    stage = "datadog_metrics_intake";
    await postDatadog(METRICS_URL, env, { series }, AbortSignal.timeout(10_000));
    console.info(JSON.stringify({ event: "telemetry_analytics_export_complete", series: series.length }));
  } catch (error) {
    if (error && typeof error === "object") error.telemetryStage = stage;
    throw error;
  }
}

async function verifyAndForwardResend(request, env) {
  if (request.method !== "POST" || new URL(request.url).pathname !== "/webhooks/resend") {
    return new Response("Not found", { status: 404 });
  }
  if (!env.RESEND_WEBHOOK_SECRET || !env.DATADOG_API_KEY) {
    return new Response("Webhook receiver is not configured", { status: 503 });
  }
  let rawBody;
  try {
    rawBody = await readBoundedText(request, 256_000);
  } catch (error) {
    return new Response(error?.message === "payload_limit" ? "Payload too large" : "Invalid payload", {
      status: error?.message === "payload_limit" ? 413 : 400,
    });
  }
  const valid = await verifySvixSignature({
    secret: env.RESEND_WEBHOOK_SECRET,
    id: request.headers.get("svix-id"),
    timestamp: request.headers.get("svix-timestamp"),
    signatures: request.headers.get("svix-signature"),
    rawBody,
  });
  if (!valid) return new Response("Invalid signature", { status: 401 });

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response("Invalid payload", { status: 400 });
  }
  const record = safeResendRecord(payload);
  if (!record) return new Response(null, { status: 204 });
  try {
    await postDatadog(LOGS_URL, env, [{
      ...record,
      message: record.type,
      service: "resend",
      ddsource: "resend",
      status: ["email.bounced", "email.failed", "email.complained", "email.suppressed"].includes(record.type) ? "error" : "info",
      ddtags: "env:production",
    }], AbortSignal.timeout(10_000));
  } catch {
    return new Response("Telemetry intake unavailable", { status: 503 });
  }
  return new Response(null, { status: 204 });
}

async function readBoundedText(request, maxBytes) {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) throw new Error("payload_limit");
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error("payload_limit");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export default {
  async fetch(request, env) {
    if (request.method === "GET" && new URL(request.url).pathname === "/health") {
      const ready = Boolean(env.DATADOG_API_KEY && env.CLOUDFLARE_ANALYTICS_TOKEN && env.RESEND_WEBHOOK_SECRET);
      return Response.json({ status: ready ? "ready" : "not_configured" }, {
        status: ready ? 200 : 503,
        headers: { "Cache-Control": "no-store" },
      });
    }
    return verifyAndForwardResend(request, env);
  },
  async tail(events, env) {
    try {
      await flushTail(events, env);
    } catch (error) {
      console.error(JSON.stringify({ event: "telemetry_tail_export_failed", stage: "datadog_logs_intake", category: error?.name || "Error" }));
    }
  },
  async scheduled(_controller, env, context) {
    context.waitUntil(collectCloudflareMetrics(env).catch((error) => {
      console.error(JSON.stringify({ event: "telemetry_analytics_export_failed", stage: error?.telemetryStage || "configuration_or_setup", category: error?.name || "Error" }));
      throw new Error("Telemetry analytics export failed");
    }));
  },
};

export { buildAnalyticsQuery, collectCloudflareMetrics, collectMetrics, flushTail, verifyAndForwardResend };
