// SPDX-License-Identifier: MPL-2.0
const SERVICE_BY_SCRIPT = Object.freeze({
  "viramayak-backbone": "viramayak-backbone",
  "viramayak-ops": "viramayak-ops",
  "ticket-summary-portal": "ticket-summary-portal",
});

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"]);
const SAFE_EVENTS = new Set([
  "http_request",
  "order_created",
  "pos_sale_committed",
  "order_approved",
  "order_rejected",
  "ops_cron_complete",
  "ops_cron_failure",
  "outbox_action_failed",
  "dr_sync_failed",
  "ocr_failed",
  "telegram_order_notification",
  "telegram_order_approval_notification",
  "telegram_message_pointer_save_failed",
  "telegram_order_approval_pointer_save_failed",
  "inventory_alarm_failure",
  "inventory_reconciliation_failure",
  "inventory_mirror_failure",
  "inventory_seed_failure",
]);
const SAFE_LOG_PREFIXES = new Map([
  ["[OUTBOX_ACTION_FAILED]", "outbox_action_failed"],
  ["[Google Form DR Sync Error]", "dr_sync_failed"],
  ["[DR Retry Error]", "dr_sync_failed"],
  ["[Queue Consumer] DR sync attempt failed", "dr_sync_failed"],
  ["[Gemini OCR Error]", "ocr_failed"],
  ["[Queue Consumer] Slip OCR failed", "ocr_failed"],
  ["[EventInventoryDO] D1 alarm sync error:", "inventory_alarm_failure"],
  ["[EventInventoryDO] Unhandled exception in alarm():", "inventory_alarm_failure"],
  ["[EventInventoryDO] Order reconciliation failed:", "inventory_reconciliation_failure"],
  ["[EventInventoryDO] Durable mirror retry failed:", "inventory_mirror_failure"],
  ["[EventInventoryDO] Failed to pre-seed seats from D1:", "inventory_seed_failure"],
]);

function parseStructuredMessage(message) {
  if (message && typeof message === "object" && !Array.isArray(message)) return message;
  if (Array.isArray(message) && message.length === 1 && typeof message[0] === "string") {
    return parseStructuredMessage(message[0]);
  }
  if (Array.isArray(message) && typeof message[0] === "string") {
    const prefix = SAFE_LOG_PREFIXES.get(message[0]);
    if (prefix) return { event: prefix, action: message[1]?.action };
  }
  if (typeof message !== "string" || message.length > 8192) return null;
  for (const [prefix, event] of SAFE_LOG_PREFIXES) {
    if (message.startsWith(prefix)) return { event };
  }
  try {
    const parsed = JSON.parse(message);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function finiteNumber(value, min = 0, max = 1_000_000_000) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
}

export function normalizeTailLog(trace, log) {
  const service = SERVICE_BY_SCRIPT[trace?.scriptName];
  const fields = parseStructuredMessage(log?.message);
  if (!service || !fields || !SAFE_EVENTS.has(fields.event)) return null;

  const event = fields.event;
  const record = { event, service, env: "production" };
  if (event === "http_request") {
    const method = String(fields.method || "").toUpperCase();
    const status = finiteNumber(fields.status, 100, 599);
    const duration = finiteNumber(fields.duration_ms);
    if (!ALLOWED_METHODS.has(method) || status === undefined || duration === undefined) return null;
    record.method = method;
    record.http_status = status;
    record.duration_ms = duration;
    return record;
  }

  if (event === "pos_sale_committed") {
    const method = String(fields.payment_method || "").toLowerCase();
    if (["cash", "card", "comp"].includes(method)) record.payment_method = method;
  }

  if (event === "order_created" || event === "pos_sale_committed" || event === "order_approved") {
    const tickets = finiteNumber(fields.tickets, 0, 1000);
    if (tickets !== undefined) record.tickets = tickets;
  }

  if (event === "ops_cron_complete" || event === "ops_cron_failure") {
    const duration = finiteNumber(fields.duration_ms);
    if (duration !== undefined) record.duration_ms = duration;
  }

  if (event.startsWith("telegram_")) {
    const deliveryStatus = String(fields.status || "").toUpperCase();
    if (["SENT", "FAILED", "DISABLED"].includes(deliveryStatus)) record.delivery_status = deliveryStatus;
    else if (event.endsWith("_failed")) record.delivery_status = "FAILED";
  }

  if (event === "outbox_action_failed") {
    const action = String(fields.action || "").toLowerCase();
    if (["email", "telegram", "google_sheets", "slip_ocr", "ticket_issue"].includes(action)) record.action = action;
  }

  return record;
}

export function normalizeTailException(trace, exception) {
  const service = SERVICE_BY_SCRIPT[trace?.scriptName];
  if (!service || !exception) return null;
  const description = `${exception?.name || ""} ${exception?.message || ""} ${exception?.stack || ""}`;
  const errorType = /D1_ERROR|SQLITE_(?:NOMEM|CONSTRAINT|BUSY|IOERR)|D1Database/i.test(description)
    ? "d1"
    : /EventInventoryDO|DurableObject|durable object/i.test(description)
      ? "durable_object"
      : "runtime";
  return {
    event: "worker_exception",
    service,
    env: "production",
    outcome: "error",
    error_type: errorType,
  };
}

export function serviceForScript(scriptName) {
  return SERVICE_BY_SCRIPT[scriptName] || null;
}

export function classifyResendEvent(type) {
  const categories = new Set([
    "email.sent",
    "email.delivered",
    "email.delivery_delayed",
    "email.bounced",
    "email.failed",
    "email.complained",
    "email.suppressed",
  ]);
  return categories.has(type) ? type : null;
}

export function safeResendRecord(payload) {
  const event = classifyResendEvent(payload?.type);
  if (!event) return null;
  const createdAt = typeof payload.created_at === "string" && Number.isFinite(Date.parse(payload.created_at))
    ? new Date(payload.created_at).toISOString()
    : undefined;
  return { type: event, service: "resend", env: "production", ...(createdAt ? { timestamp: createdAt } : {}) };
}

export async function verifySvixSignature({ secret, id, timestamp, signatures, rawBody, now = Date.now() }) {
  if (!secret || !id || !timestamp || !signatures || typeof rawBody !== "string") return false;
  const issuedAt = Number(timestamp);
  if (!Number.isInteger(issuedAt) || Math.abs(Math.floor(now / 1000) - issuedAt) > 300) return false;

  const encodedSecret = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  let secretBytes;
  try {
    secretBytes = Uint8Array.from(atob(encodedSecret), (character) => character.charCodeAt(0));
  } catch {
    return false;
  }

  const key = await crypto.subtle.importKey("raw", secretBytes, { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const message = new TextEncoder().encode(`${id}.${timestamp}.${rawBody}`);
  for (const token of signatures.trim().split(/\s+/)) {
    const [version, encodedSignature] = token.split(",", 2);
    if (version !== "v1" || !encodedSignature) continue;
    try {
      const signature = Uint8Array.from(atob(encodedSignature), (character) => character.charCodeAt(0));
      if (await crypto.subtle.verify("HMAC", key, signature, message)) return true;
    } catch {
      // Ignore malformed signature candidates; reject unless a valid candidate verifies.
    }
  }
  return false;
}
