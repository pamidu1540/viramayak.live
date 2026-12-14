// SPDX-License-Identifier: MPL-2.0
import { reportErrorToHoneybadger } from "./honeybadger";

type TelegramEnv = {
  TELEGRAM_NOTIFICATIONS_ENABLED?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  DB?: D1Database;
  HONEYBADGER_API_KEY?: string;
  HONEYBADGER_ENVIRONMENT?: string;
};

type ApprovalNotice = {
  orderId: string;
  referenceCode: string;
  attendeeName: string;
  quantity: number;
  amountDue: number;
  verifierName: string;
  categoryCounts: Array<{ name: string; quantity: number }>;
  messageId?: number | null;
  chatId?: string | null;
  decision?: "APPROVED" | "REJECTED" | "REJECTED_GRACE";
  rejectionReason?: string;
};

export class TelegramDeliveryError extends Error {
  constructor(readonly reason: string) {
    super(`Telegram notification delivery failed (${reason})`);
    this.name = "TelegramDeliveryError";
  }
}

function clean(value: unknown, max: number): string {
  return String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max);
}

function timestamp(): string {
  return new Intl.DateTimeFormat("en-LK", {
    timeZone: "Asia/Colombo", day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: true,
  }).format(new Date());
}

function money(amount: number): string {
  return new Intl.NumberFormat("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
}

type TelegramResult = { messageId: number | null; editUnavailable?: boolean; reason?: string };

async function telegramCall(env: TelegramEnv, method: "sendMessage" | "editMessageText", payload: Record<string, unknown>): Promise<TelegramResult> {
  const token = (env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = (env.TELEGRAM_CHAT_ID || "").trim();
  if (token.length < 32 || token.length > 256 || !/^\d+:[A-Za-z0-9_-]+$/.test(token) || !/^-[1-9]\d{0,18}$/.test(chatId)) return { messageId: null, reason: "CONFIGURATION" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", redirect: "manual", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload), signal: controller.signal,
    });
    if (!response.body) return { messageId: null, reason: "EMPTY_RESPONSE" };
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    let size = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 32 * 1024) { await reader.cancel(); return { messageId: null, reason: "RESPONSE_LIMIT" }; }
        text += decoder.decode(chunk.value, { stream: true });
      }
    } finally { reader.releaseLock(); }
    const result = JSON.parse(text + decoder.decode());
    if (method === "editMessageText" && response.status === 400 && /message is not modified/i.test(result?.description || "")) {
      return { messageId: Number(payload.message_id) };
    }
    if (!response.ok || result?.ok !== true) return {
      messageId: null, reason: `HTTP_${response.status}`,
      editUnavailable: method === "editMessageText" && response.status === 400 &&
        /message to edit not found|message can(?:not|'t) be edited/i.test(result?.description || ""),
    };
    const id = method === "editMessageText" ? payload.message_id : result?.result?.message_id;
    return Number.isSafeInteger(id) && Number(id) > 0 ? { messageId: Number(id) } : { messageId: null, reason: "INVALID_RESPONSE" };
  } catch {
    return { messageId: null, reason: controller.signal.aborted ? "TIMEOUT" : "NETWORK_OR_RESPONSE" };
  } finally {
    clearTimeout(timer);
  }
}

/** Durable queue action for receipt submissions. Throwing leaves its outbox action unacknowledged for retry. */
export async function deliverPendingOrderNotification(env: TelegramEnv, orderId: string, slipKey: string, receiptReplaced: boolean): Promise<void> {
  if (env.TELEGRAM_NOTIFICATIONS_ENABLED !== "true") return;
  if (!env.DB) throw new TelegramDeliveryError("DATABASE_UNAVAILABLE");
  const db = env.DB;
  const order: any = await db.prepare(
    `SELECT reference_code, attendee_name, quantity, amount_due, status, slip_r2_key,
            telegram_chat_id, telegram_message_id
     FROM orders WHERE id = ?`,
  ).bind(orderId).first();
  // Old queue messages must not notify for a receipt that has since been replaced or reviewed.
  if (!order || order.status !== "UNDER_REVIEW" || order.slip_r2_key !== slipKey) return;
  const { results = [] } = await db.prepare(
    `SELECT c.name, SUM(oi.quantity) AS quantity
     FROM order_items oi JOIN ticket_categories c ON c.id = oi.category_id
     WHERE oi.order_id = ? GROUP BY c.id, c.name ORDER BY c.name`,
  ).bind(orderId).all();
  const categoryCounts = (results as any[]).filter((item) => Number.isSafeInteger(Number(item.quantity)) && Number(item.quantity) > 0)
    .slice(0, 20).map((item) => `• ${clean(item.name, 80) || "Admission"} × ${Number(item.quantity)}`);
  const text = [
    receiptReplaced ? "🔄 RECEIPT UPDATED — AWAITING VERIFICATION" : "🔔 NEW ORDER — AWAITING VERIFICATION",
    `Name: ${clean(order.attendee_name, 120) || "Not provided"}`,
    `Reference: ${clean(order.reference_code, 64)}`,
    `Tickets: ${Number(order.quantity)} total`,
    ...categoryCounts,
    `Amount: LKR ${money(Number(order.amount_due))}`,
    `${receiptReplaced ? "Updated" : "Submitted"}: ${timestamp()}`,
  ].join("\n");
  const token = (env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = (env.TELEGRAM_CHAT_ID || "").trim();
  if (token.length < 32 || token.length > 256 || !/^\d+:[A-Za-z0-9_-]+$/.test(token) || !/^-[1-9]\d{0,18}$/.test(chatId)) {
    throw new TelegramDeliveryError("CONFIGURATION");
  }
  let result: TelegramResult;
  const messageId = Number(order.telegram_message_id);
  if (receiptReplaced && Number.isSafeInteger(messageId) && messageId > 0) {
    result = await telegramCall(env, "editMessageText", {
      chat_id: order.telegram_chat_id || chatId, message_id: messageId, text,
      link_preview_options: { is_disabled: true },
    });
    // A transient edit failure is retried as an edit, never converted to a duplicate send.
    if (!result.messageId && !result.editUnavailable) throw new TelegramDeliveryError(result.reason || "EDIT_FAILED");
  } else {
    result = { messageId: null };
  }
  if (!result.messageId) {
    result = await telegramCall(env, "sendMessage", {
      chat_id: chatId, text, disable_notification: false,
      link_preview_options: { is_disabled: true },
    });
  }
  if (!result.messageId) throw new TelegramDeliveryError(result.reason || "SEND_FAILED");
  await db.prepare(
    `UPDATE orders SET telegram_chat_id = ?, telegram_message_id = ?,
     telegram_message_updated_at = datetime('now') WHERE id = ? AND status = 'UNDER_REVIEW' AND slip_r2_key = ?`,
  ).bind(chatId, result.messageId, orderId, slipKey).run();
  console.info({ event: "telegram_order_notification", orderId, status: "SENT", edited: Boolean(receiptReplaced && messageId > 0) });
}

/** Best-effort post-commit notification; never changes the order approval result. */
export async function notifyOrderApproved(env: TelegramEnv, notice: ApprovalNotice, ctx?: Pick<ExecutionContext, "waitUntil">): Promise<void> {
  if (env.TELEGRAM_NOTIFICATIONS_ENABLED !== "true") return;
  if (!notice.orderId || !notice.referenceCode || !Number.isSafeInteger(notice.quantity) || notice.quantity < 1 ||
      !Number.isFinite(notice.amountDue) || notice.amountDue < 0) {
    reportErrorToHoneybadger(new Error("Invalid Telegram approval payload"), env.HONEYBADGER_API_KEY, ctx,
      { action: "telegram_approval_validate" }, env.HONEYBADGER_ENVIRONMENT || "production");
    return;
  }
  const configChatId = (env.TELEGRAM_CHAT_ID || "").trim();
  const decision = notice.decision || "APPROVED";
  const approved = decision === "APPROVED";
  const text = [
    approved ? "✅ ORDER APPROVED — TICKETS ISSUED" : decision === "REJECTED_GRACE" ? "⚠️ RECEIPT REJECTED — AWAITING REUPLOAD" : "❌ ORDER REJECTED",
    `Name: ${clean(notice.attendeeName, 120) || "Not provided"}`,
    `Reference: ${clean(notice.referenceCode, 64)}`,
    `Tickets: ${notice.quantity} total`,
    ...(notice.categoryCounts || []).filter((item) => Number.isSafeInteger(item.quantity) && item.quantity > 0).slice(0, 20).map((item) => `• ${clean(item.name, 80) || "Admission"} × ${item.quantity}`),
    `Amount: LKR ${money(notice.amountDue)}`,
    `${approved ? "Verified" : "Reviewed"} by: ${clean(notice.verifierName, 120) || "Verifier"}`,
    ...(!approved ? [`Reason: ${clean(notice.rejectionReason, 240) || "Payment receipt could not be verified."}`] : []),
    `${approved ? "Approved" : "Rejected"}: ${timestamp()}`,
  ].join("\n");

  let messageId: number | null = null;
  let chatId = configChatId;
  if (Number.isSafeInteger(notice.messageId) && Number(notice.messageId) > 0) {
    chatId = notice.chatId || configChatId;
    const edited = await telegramCall(env, "editMessageText", {
      chat_id: chatId, message_id: notice.messageId, text,
      link_preview_options: { is_disabled: true },
    });
    messageId = edited.messageId;
    if (messageId === null && !edited.editUnavailable) {
      reportErrorToHoneybadger(new Error("Telegram approval edit failed"), env.HONEYBADGER_API_KEY, ctx,
        { action: "telegram_approval_edit", reason: edited.reason }, env.HONEYBADGER_ENVIRONMENT || "production");
      return;
    }
  }
  if (messageId === null) {
    const sent = await telegramCall(env, "sendMessage", {
      chat_id: configChatId, text, disable_notification: false,
      link_preview_options: { is_disabled: true },
    });
    messageId = sent.messageId;
    chatId = configChatId;
  }
  if (messageId === null || !env.DB) {
    if (messageId === null) {
      console.warn({ event: "telegram_order_approval_notification", orderId: notice.orderId, status: "FAILED" });
      reportErrorToHoneybadger(new Error("Telegram approval notification failed"), env.HONEYBADGER_API_KEY, ctx,
        { action: "telegram_approval_send" }, env.HONEYBADGER_ENVIRONMENT || "production");
    }
    return;
  }
  await env.DB.prepare(
    "UPDATE orders SET telegram_chat_id = ?, telegram_message_id = ?, telegram_message_updated_at = datetime('now') WHERE id = ? AND status = ?",
  ).bind(chatId, messageId, notice.orderId, decision).run().catch((error: unknown) => {
    console.warn({ event: "telegram_order_approval_pointer_save_failed", orderId: notice.orderId });
    reportErrorToHoneybadger(error, env.HONEYBADGER_API_KEY, ctx, { action: "telegram_approval_pointer" }, env.HONEYBADGER_ENVIRONMENT || "production");
  });
  console.info({ event: "telegram_order_approval_notification", orderId: notice.orderId, status: "SENT", edited: Number.isSafeInteger(notice.messageId) });
}

export async function notifyOrderRejected(env: TelegramEnv, notice: ApprovalNotice & { decision: "REJECTED" | "REJECTED_GRACE" }, ctx?: Pick<ExecutionContext, "waitUntil">): Promise<void> {
  await notifyOrderApproved(env, notice, ctx);
}
