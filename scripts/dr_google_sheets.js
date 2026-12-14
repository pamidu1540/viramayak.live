// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK Google Sheets DR mirror (Apps Script V8).
 * Paste this file into the bound Apps Script project for the DR spreadsheet.
 * Configure Script Property DR_HMAC_SECRET before deploying as a web app.
 * The same secret must be configured as GOOGLE_FORM_HMAC_SECRET on both Workers.
 *
 * Request authentication: HMAC-SHA256 over a timestamped, nonce-bearing
 * canonical request. The timestamp limits replay time; ScriptCache rejects
 * reused request nonces. Event IDs and processing checkpoints persist in the ledger.
 */
const CONFIG = Object.freeze({
  TIME_ZONE: "Asia/Colombo",
  UTC_OFFSET: "+05:30",
  LEDGER_SHEET: "Audit_Ledger",
  ORDERS_SHEET: "Live_Orders",
  POS_SHEET: "POS_Sales",
  HEADER_BG: "#1a1a24",
  HEADER_FG: "#ffffff",
  LOCK_TIMEOUT_MS: 5000,
  MAX_BODY_CHARS: 50000,
  MAX_CLOCK_SKEW_MS: 5 * 60 * 1000,
  CACHE_TTL_SECONDS: 600,
  ALLOWED_EVENTS: Object.freeze([
    "ORDER_RESERVED", "ORDER_RESERVATION_FAILED", "ORDER_CREATED",
    "ORDER_CANCELLED", "SLIP_SUBMITTED", "SLIP_UPLOADED", "SLIP_REUPLOAD",
    "UPLOAD_FAILED", "INSPECTION_LOCKED", "LOCK_CONFLICT", "ORDER_APPROVED",
    "ORDER_REJECTED", "ORDER_EXPIRED", "POS_TICKET_ISSUED",
  ]),
});

function doPost(e) {
  const rawBody = e && e.postData && e.postData.contents ? e.postData.contents : "";
  if (!rawBody || rawBody.length > CONFIG.MAX_BODY_CHARS) {
    return jsonResponse({ success: false, error: "Invalid payload size" });
  }
  if (!verifySignedRequest(e, "POST", "", rawBody)) {
    return jsonResponse({ success: false, error: "Unauthorized request" });
  }

  const lock = LockService.getScriptLock();
  let acquired = false;
  try {
    acquired = lock.tryLock(CONFIG.LOCK_TIMEOUT_MS);
    if (!acquired) return jsonResponse({ success: false, error: "Busy; retry later" });

    let data;
    try {
      data = JSON.parse(rawBody);
    } catch (_) {
      return jsonResponse({ success: false, error: "Malformed JSON" });
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return jsonResponse({ success: false, error: "Expected a JSON object" });
    }

    const eventId = boundedText(data.eventId, 100);
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(eventId)) return jsonResponse({ success: false, error: "A valid event ID is required" });
    const cache = CacheService.getScriptCache();

    const eventType = boundedText(data.eventType || data.event, 64).toUpperCase();
    if (CONFIG.ALLOWED_EVENTS.indexOf(eventType) === -1) {
      return jsonResponse({ success: false, error: "Unsupported event type" });
    }

    const order = data.order && typeof data.order === "object" ? data.order : {};
    const timestamp = boundedText(data.timestamp, 64) || new Date().toISOString();
    const sheetTimestamp = formatColomboTimestamp(timestamp);
    const orderId = boundedText(data.orderId || order.id || data.order_id, 128);
    const refCode = boundedText(data.referenceCode || order.reference_code, 128);
    const category = boundedText(data.passDetails || order.category_name || order.category_id || "Standard", 160);
    const amountValue = Number(data.totalAmount || order.amount_due || order.total_amount_lkr || 0);
    if (!Number.isFinite(amountValue) || amountValue < 0 || amountValue > 1000000000) {
      return jsonResponse({ success: false, error: "Invalid amount" });
    }
    const attendeeName = boundedText(data.attendeeName || order.attendee_name || order.buyer_name, 200);
    const attendeePhone = boundedText(data.attendeePhone || order.attendee_phone || order.buyer_phone, 80);
    const attendeeEmail = boundedText(data.attendeeEmail || order.attendee_email || order.buyer_email, 254);
    const verifier = boundedText(data.verifier || data.verifier_id || "N/A", 160);
    const notes = boundedText(data.decisionNotes || data.rejection_reason || data.notes, 1000);
    const slipKey = boundedText(data.slipKey || order.slip_key, 500);
    const ticketTokens = boundedText(data.ticketTokens || "N/A", 500);
    const seats = normalizeSeats(data.seats !== undefined ? data.seats : order.seats || order.seat_numbers_json);

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw new Error("No active spreadsheet is bound to this script");

    const ledger = getOrCreateSheet(ss, CONFIG.LEDGER_SHEET, [
      "Timestamp", "Event Type", "Order ID", "Reference Code", "Category / Pass Details",
      "Amount (LKR)", "Attendee Name", "Attendee Phone", "Attendee Email", "Seats",
      "Verifier / Operator", "Notes / Reason", "Slip Key", "Ticket Tokens (Masked)", "Raw Payload",
      "Event ID", "Processing State",
    ]);
    let ledgerRow = findKeyRow(ledger, 16, eventId);
    if (ledgerRow > 0 && ledger.getRange(ledgerRow, 17).getValue() === "DONE") {
      return jsonResponse({ success: true, duplicate: true, eventId: eventId });
    }
    if (ledgerRow < 0) {
      ledger.appendRow([
      sheetTimestamp, eventType, orderId, refCode, category, amountValue, attendeeName,
      attendeePhone, attendeeEmail, seats, verifier, notes, slipKey, ticketTokens,
      JSON.stringify(redactPayload(data)), eventId, "PENDING",
      ].map(safeCell));
      ledgerRow = ledger.getLastRow();
      SpreadsheetApp.flush();
    }

    if (orderId || refCode) {
      updateLiveOrdersSheet(ss, {
        orderId: orderId, refCode: refCode, eventType: eventType, passDetails: category,
        amount: amountValue, attendeeName: attendeeName, attendeePhone: attendeePhone,
        attendeeEmail: attendeeEmail, seats: seats, verifier: boundedText(data.snapshotVerifier, 160) || verifier,
        decisionNotes: boundedText(data.snapshotDecisionNotes, 1000) || notes, slipKey: slipKey, updatedAt: sheetTimestamp,
        orderStatus: data.orderStatus, orderVersion: data.orderVersion,
        snapshotUpdatedAt: data.snapshotUpdatedAt,
      });
    }

    if (eventType === "POS_TICKET_ISSUED") {
      const pos = getOrCreateSheet(ss, CONFIG.POS_SHEET, [
        "Timestamp", "Reference Code", "Order ID", "Category", "Amount (LKR)",
        "Seats", "Cashier / Station", "Notes",
        "Event ID",
      ]);
      if (findKeyRow(pos, 9, eventId) < 0) pos.appendRow([sheetTimestamp, refCode, orderId, category, amountValue, seats, verifier, notes, eventId].map(safeCell));
    }

    SpreadsheetApp.flush();
    ledger.getRange(ledgerRow, 17).setValue("DONE");
    SpreadsheetApp.flush();
    cache.put("event:" + eventId, "done", CONFIG.CACHE_TTL_SECONDS);
    return jsonResponse({ success: true, event: eventType, eventId: eventId || null, ref: refCode || orderId, timestamp: timestamp });
  } catch (err) {
    console.error("DR write failed", err && err.message ? err.message : String(err));
    return jsonResponse({ success: false, error: "Failed to process DR record" });
  } finally {
    if (acquired) lock.releaseLock();
  }
}

/** Convert UTC/epoch timestamps into an explicit Sri Lanka offset for sheet display. */
function formatColomboTimestamp(value) {
  const date = parseTimestamp(value);
  if (!date) return boundedText(value, 64);
  return Utilities.formatDate(date, CONFIG.TIME_ZONE, "yyyy-MM-dd'T'HH:mm:ss") + CONFIG.UTC_OFFSET;
}

function parseTimestamp(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (typeof value === "number" && Number.isFinite(value)) {
    const millis = value < 100000000000 ? value * 1000 : value;
    const date = new Date(millis);
    return Number.isFinite(date.getTime()) ? date : null;
  }
  const text = String(value == null ? "" : value).trim();
  if (!text) return null;
  if (/^\d{10,13}$/.test(text)) return parseTimestamp(Number(text));
  const millis = Date.parse(text);
  return Number.isFinite(millis) ? new Date(millis) : null;
}

/** One-time migration for existing timestamp columns; safe to run again. */
function convertExistingTimestampsToColombo() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error("No active spreadsheet is bound to this script");
  const columns = [
    [CONFIG.LEDGER_SHEET, "Timestamp"],
    [CONFIG.ORDERS_SHEET, "Last Updated"],
    [CONFIG.POS_SHEET, "Timestamp"],
  ];
  let converted = 0;
  columns.forEach(function(entry) {
    const sheet = ss.getSheetByName(entry[0]);
    if (!sheet || sheet.getLastRow() < 2) return;
    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
    const column = headers.indexOf(entry[1]) + 1;
    if (!column) return;
    const range = sheet.getRange(2, column, sheet.getLastRow() - 1, 1);
    const values = range.getValues();
    let changed = false;
    values.forEach(function(row) {
      const parsed = parseTimestamp(row[0]);
      if (!parsed) return;
      const formatted = formatColomboTimestamp(parsed);
      if (row[0] !== formatted) {
        row[0] = formatted;
        converted++;
        changed = true;
      }
    });
    if (changed) range.setValues(values);
  });
  SpreadsheetApp.flush();
  return "Converted " + converted + " timestamp cell(s) to Asia/Colombo (UTC+05:30).";
}

function doGet(e) {
  const action = boundedText(e && e.parameter && e.parameter.action || "ping", 16).toLowerCase();
  if (["ping", "list", "stats"].indexOf(action) === -1) {
    return jsonResponse({ success: false, error: "Unsupported action" });
  }
  if (!verifySignedRequest(e, "GET", action, "")) {
    return jsonResponse({ success: false, error: "Unauthorized request" });
  }
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw new Error("No active spreadsheet is bound to this script");
    if (action === "list") return handleListAction(ss);
    if (action === "stats") return handleStatsAction(ss);
    return jsonResponse({ success: true, service: "viramayak-dr-sheets", version: "4.0.0", timestamp: new Date().toISOString() });
  } catch (err) {
    console.error("DR read failed", err && err.message ? err.message : String(err));
    return jsonResponse({ success: false, error: "Failed to read DR data" });
  }
}

function verifySignedRequest(e, method, action, body) {
  const params = e && e.parameter ? e.parameter : {};
  const timestamp = String(params.dr_ts || "");
  const nonce = String(params.dr_nonce || "");
  const provided = String(params.dr_sig || "");
  const secret = PropertiesService.getScriptProperties().getProperty("DR_HMAC_SECRET");
  const millis = Number(timestamp);
  if (!secret || secret.length < 32 || !Number.isFinite(millis) || Math.abs(Date.now() - millis) > CONFIG.MAX_CLOCK_SKEW_MS) return false;
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(nonce) || !/^[A-Za-z0-9_-]{40,50}$/.test(provided)) return false;

  const canonical = method === "POST"
    ? "POST\n" + timestamp + "\n" + nonce + "\n" + body
    : "GET\n" + action + "\n" + timestamp + "\n" + nonce + "\n";
  const digest = Utilities.computeHmacSha256Signature(canonical, secret, Utilities.Charset.UTF_8);
  const expected = Utilities.base64EncodeWebSafe(digest).replace(/=+$/, "");
  if (!constantTimeEqual(expected, provided)) return false;

  const cache = CacheService.getScriptCache();
  const nonceKey = "nonce:" + nonce;
  if (cache.get(nonceKey)) return false;
  cache.put(nonceKey, "used", CONFIG.CACHE_TTL_SECONDS);
  return true;
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let i = 0; i < left.length; i++) mismatch |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return mismatch === 0;
}

function handleListAction(ss) {
  const sheet = ss.getSheetByName(CONFIG.ORDERS_SHEET);
  if (!sheet || sheet.getLastRow() <= 1) return jsonResponse({ success: true, count: 0, rows: [] });
  const values = sheet.getDataRange().getValues();
  const headers = values[0];
  const rows = values.slice(1).map(function(row) {
    const item = {};
    headers.forEach(function(header, index) { item[toCamelCase(String(header))] = row[index]; });
    item.orderId = item.orderId || row[0];
    item.referenceCode = item.referenceCode || row[1];
    item.status = item.currentStatus || row[2];
    return item;
  });
  return jsonResponse({ success: true, count: rows.length, rows: rows });
}

function handleStatsAction(ss) {
  const sheet = ss.getSheetByName(CONFIG.ORDERS_SHEET);
  if (!sheet || sheet.getLastRow() <= 1) return jsonResponse({ success: true, totalOrders: 0, totalRevenueLkr: 0, statusCounts: {} });
  const values = sheet.getDataRange().getValues();
  const statusCounts = {};
  let totalRevenue = 0;
  for (let i = 1; i < values.length; i++) {
    const status = String(values[i][2] || "UNKNOWN");
    const amount = Number(values[i][4]) || 0;
    statusCounts[status] = (statusCounts[status] || 0) + 1;
    if (/APPROVED|POS|COMPLETED/.test(status)) totalRevenue += amount;
  }
  return jsonResponse({ success: true, totalOrders: values.length - 1, totalRevenueLkr: totalRevenue, statusCounts: statusCounts, timestamp: new Date().toISOString() });
}

function updateLiveOrdersSheet(ss, item) {
  const sheet = getOrCreateSheet(ss, CONFIG.ORDERS_SHEET, [
    "Order ID", "Reference Code", "Current Status", "Category", "Amount (LKR)",
    "Attendee Name", "Phone", "Email", "Seats", "Verifier / Cashier", "Decision Notes",
    "Slip Key", "Last Updated",
    "Order Version",
  ]);
  let targetRow = item.orderId ? findKeyRow(sheet, 1, item.orderId) : -1;
  if (targetRow < 0 && item.refCode) targetRow = findKeyRow(sheet, 2, item.refCode);
  const existing = targetRow > 0 ? sheet.getRange(targetRow, 1, 1, 14).getValues()[0] : null;
  const status = boundedText(item.orderStatus, 32) || mapEventToStatus(item.eventType);
  // Operational errors do not create phantom bookings or replace lifecycle status.
  if (!status) return;
  const version = Number.isSafeInteger(item.orderVersion) && item.orderVersion >= 0 ? item.orderVersion : -1;
  const previousVersion = existing && existing[13] !== "" ? Number(existing[13]) : -1;
  const updatedAt = formatColomboTimestamp(item.snapshotUpdatedAt || item.updatedAt);
  if (existing && (version < previousVersion || (version === previousVersion &&
    timestampMillis(updatedAt) < timestampMillis(existing[12])))) return;
  const values = [
    item.orderId, item.refCode, status, item.passDetails,
    item.amount, item.attendeeName, item.attendeePhone, item.attendeeEmail, item.seats,
    item.verifier, item.decisionNotes, item.slipKey, updatedAt, version,
  ].map(safeCell);
  if (existing) {
    // Legacy partial event payloads may omit useful contact/seat metadata.
    for (let column = 0; column < 12; column++) {
      if (column !== 2 && column !== 4 && (values[column] === "" || values[column] === "N/A")) values[column] = existing[column];
    }
  }
  if (targetRow > 0) sheet.getRange(targetRow, 1, 1, values.length).setValues([values]);
  else sheet.appendRow(values);
}

function timestampMillis(value) {
  const date = parseTimestamp(value);
  return date ? date.getTime() : 0;
}

function mapEventToStatus(eventType) {
  const statuses = {
    ORDER_RESERVED: "PENDING_UPLOAD", ORDER_CREATED: "PENDING_UPLOAD", ORDER_CANCELLED: "CANCELLED",
    SLIP_SUBMITTED: "UNDER_REVIEW", SLIP_UPLOADED: "UNDER_REVIEW", SLIP_REUPLOAD: "UNDER_REVIEW",
    INSPECTION_LOCKED: "UNDER_REVIEW", ORDER_APPROVED: "APPROVED",
    ORDER_REJECTED: "REJECTED", ORDER_EXPIRED: "EXPIRED", POS_TICKET_ISSUED: "APPROVED",
  };
  return statuses[eventType] || null;
}

function findKeyRow(sheet, column, key) {
  if (!key || sheet.getLastRow() < 2) return -1;
  const cache = CacheService.getScriptCache();
  const cacheKey = "row:" + sheet.getSheetId() + ":" + column + ":" + key;
  const cached = Number(cache.get(cacheKey));
  if (cached >= 2 && cached <= sheet.getLastRow() && String(sheet.getRange(cached, column).getValue()) === String(key)) return cached;
  const match = sheet.getRange(2, column, sheet.getLastRow() - 1, 1).createTextFinder(String(key)).matchEntireCell(true).useRegularExpression(false).findNext();
  if (!match) return -1;
  cache.put(cacheKey, String(match.getRow()), CONFIG.CACHE_TTL_SECONDS);
  return match.getRow();
}

function getOrCreateSheet(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (sheet) {
    const existing = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    for (let column = 0; column < headers.length; column++) {
      if (!existing[column]) sheet.getRange(1, column + 1).setValue(headers[column]);
    }
    return sheet;
  }
  sheet = ss.insertSheet(name);
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  const header = sheet.getRange(1, 1, 1, headers.length);
  header.setFontWeight("bold").setBackground(CONFIG.HEADER_BG).setFontColor(CONFIG.HEADER_FG).setHorizontalAlignment("center");
  sheet.setFrozenRows(1);
  sheet.autoResizeColumns(1, headers.length);
  return sheet;
}

function normalizeSeats(value) {
  if (Array.isArray(value)) return value.slice(0, 50).map(function(seat) { return boundedText(seat, 40); }).join(", ");
  return boundedText(value, 2000);
}

function boundedText(value, maxLength) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") return "";
  return String(value).trim().slice(0, maxLength);
}

function safeCell(value) {
  if (typeof value !== "string") return value;
  return /^[\s\u0000-\u001f]*[=+@]/.test(value) || /^[\s\u0000-\u001f]*-/.test(value) ? "'" + value : value;
}

function redactPayload(data) {
  const copy = JSON.parse(JSON.stringify(data));
  if (copy && Object.prototype.hasOwnProperty.call(copy, "ticketTokens")) copy.ticketTokens = "[masked]";
  if (copy && copy.order && Object.prototype.hasOwnProperty.call(copy.order, "ticket_tokens")) copy.order.ticket_tokens = "[masked]";
  return copy;
}

function jsonResponse(value) {
  // ContentService web apps return HTTP 200; callers must inspect success in this JSON body.
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function toCamelCase(value) {
  return value.replace(/[^\w\s]/g, "").replace(/(?:^\w|[A-Z]|\b\w)/g, function(letter, index) {
    return index === 0 ? letter.toLowerCase() : letter.toUpperCase();
  }).replace(/\s+/g, "");
}
