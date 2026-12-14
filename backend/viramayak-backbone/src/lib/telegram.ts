// SPDX-License-Identifier: MPL-2.0
import { reportErrorToHoneybadger } from "./honeybadger";

/** Direct, best-effort verifier alerts. No notification queue or webhook is used. */
export interface TelegramNotificationEnv {
  TELEGRAM_NOTIFICATIONS_ENABLED?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  HONEYBADGER_API_KEY?: string;
  HONEYBADGER_ENVIRONMENT?: string;
  DB?: D1Database;
}

export interface PendingOrderNotice {
  orderId: string;
  referenceCode: string;
  attendeeName: string;
  quantity: number;
  amountDue: number;
  categoryCounts: Array<{ name: string; quantity: number }>;
  receiptReplaced: boolean;
  messageId?: number | null;
  chatId?: string | null;
}

type DeliveryResult =
  | { status: "SENT"; messageId: number; edited?: boolean }
  | { status: "DISABLED" }
  | {
      status: "FAILED";
      reason:
        | "CONFIGURATION"
        | "INVALID_ORDER"
        | "API_REJECTED"
        | "TIMEOUT"
        | "NETWORK_OR_RESPONSE";
      httpStatus?: number;
      editUnavailable?: boolean;
    };

const REQUEST_TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 32 * 1024;

/** Bound the small Bot API response; never log its body or credential-bearing URL. */
async function readTelegramResult(response: Response): Promise<any> {
  if (!response.body) throw new Error("Missing notification response");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error("Notification response exceeds size limit");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

function formatTimestamp(value = new Date()): string {
  return new Intl.DateTimeFormat("en-LK", {
    timeZone: "Asia/Colombo",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(value);
}

function cleanText(value: unknown, max = 100): string {
  return String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max);
}

function categoryLines(counts: PendingOrderNotice["categoryCounts"]): string[] {
  return (Array.isArray(counts) ? counts : [])
    .filter((item) => Number.isSafeInteger(item.quantity) && item.quantity > 0)
    .slice(0, 20)
    .map((item) => `• ${cleanText(item.name, 80) || "Admission"} × ${item.quantity}`);
}

function amountText(amountDue: number): string {
  return new Intl.NumberFormat("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amountDue);
}

function pendingMessage(notice: PendingOrderNotice): string {
  return [
    notice.receiptReplaced ? "🔄 RECEIPT UPDATED — AWAITING VERIFICATION" : "🔔 NEW ORDER — AWAITING VERIFICATION",
    `Name: ${cleanText(notice.attendeeName, 120) || "Not provided"}`,
    `Reference: ${notice.referenceCode}`,
    `Tickets: ${notice.quantity} total`,
    ...categoryLines(notice.categoryCounts),
    `Amount: LKR ${amountText(notice.amountDue)}`,
    `${notice.receiptReplaced ? "Updated" : "Submitted"}: ${formatTimestamp()}`,
  ].join("\n");
}

function validConfig(env: TelegramNotificationEnv): { token: string; chatId: string } | null {
  const token = (env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = (env.TELEGRAM_CHAT_ID || "").trim();
  return token.length >= 32 && token.length <= 256 && /^\d+:[A-Za-z0-9_-]+$/.test(token) && /^-[1-9]\d{0,18}$/.test(chatId)
    ? { token, chatId }
    : null;
}

async function callTelegram(
  token: string,
  method: "sendMessage" | "editMessageText",
  payload: Record<string, unknown>,
): Promise<{ ok: true; messageId: number } | Extract<DeliveryResult, { status: "FAILED" }>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      // Workers supports manual redirects; reject 3xx so the token is never forwarded.
      redirect: "manual",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const result = await readTelegramResult(response).catch(() => null);
    if (method === "editMessageText" && response.status === 400 && /message is not modified/i.test(result?.description || "")) {
      return { ok: true, messageId: Number(payload.message_id) };
    }
    if (response.ok && result?.ok === true) {
      const messageId = method === "editMessageText" ? payload.message_id : result?.result?.message_id;
      if (typeof messageId === "number" && Number.isSafeInteger(messageId)) return { ok: true, messageId };
    }
    return {
      status: "FAILED",
      reason: "API_REJECTED",
      httpStatus: response.status,
      editUnavailable: method === "editMessageText" && response.status === 400 &&
        /message to edit not found|message can(?:not|'t) be edited/i.test(result?.description || ""),
    };
  } catch {
    return { status: "FAILED", reason: controller.signal.aborted ? "TIMEOUT" : "NETWORK_OR_RESPONSE" };
  } finally {
    clearTimeout(timer);
  }
}

async function saveMessagePointer(
  db: D1Database | undefined,
  orderId: string,
  chatId: string,
  messageId: number,
): Promise<void> {
  if (!db) return;
  await db.prepare(
    `UPDATE orders SET telegram_chat_id = ?, telegram_message_id = ?, telegram_message_updated_at = datetime('now')
     WHERE id = ? AND status = 'UNDER_REVIEW'`,
  ).bind(chatId, messageId, orderId).run();
}

export async function deliverPendingOrderNotification(
  env: TelegramNotificationEnv,
  notice: PendingOrderNotice,
): Promise<DeliveryResult> {
  if (env.TELEGRAM_NOTIFICATIONS_ENABLED !== "true") return { status: "DISABLED" };
  const config = validConfig(env);
  if (!config) return { status: "FAILED", reason: "CONFIGURATION" };
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(notice.referenceCode) || !Number.isSafeInteger(notice.quantity) || notice.quantity < 1 || !Number.isFinite(notice.amountDue) || notice.amountDue < 0)
    return { status: "FAILED", reason: "INVALID_ORDER" };

  const text = pendingMessage(notice);
  if (notice.receiptReplaced && Number.isSafeInteger(notice.messageId) && notice.messageId! > 0) {
    const edited = await callTelegram(config.token, "editMessageText", {
      chat_id: notice.chatId || config.chatId,
      message_id: notice.messageId,
      text,
      link_preview_options: { is_disabled: true },
    });
    if ("ok" in edited) return { status: "SENT", messageId: edited.messageId, edited: true };
    // A timeout, rate limit, or server failure does not prove the edit failed.
    // Sending another message here would duplicate the verifier alert.
    if (!edited.editUnavailable) return edited;
  }

  const sent = await callTelegram(config.token, "sendMessage", {
    chat_id: config.chatId,
    text,
    disable_notification: false,
    link_preview_options: { is_disabled: true },
  });
  if (!("ok" in sent)) return sent;
  await saveMessagePointer(env.DB, notice.orderId, config.chatId, sent.messageId).catch(() => {
    console.warn({ event: "telegram_message_pointer_save_failed", orderId: notice.orderId });
  });
  return { status: "SENT", messageId: sent.messageId };
}

/** Approval path used by Ops to edit the pending order alert in place. */
export async function deliverApprovedOrderNotification(
  env: TelegramNotificationEnv,
  notice: Omit<PendingOrderNotice, "receiptReplaced" | "messageId" | "chatId"> & {
    verifierName: string;
    messageId?: number | null;
    chatId?: string | null;
  },
): Promise<DeliveryResult> {
  if (env.TELEGRAM_NOTIFICATIONS_ENABLED !== "true") return { status: "DISABLED" };
  const config = validConfig(env);
  if (!config) return { status: "FAILED", reason: "CONFIGURATION" };
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(notice.referenceCode) || !Number.isSafeInteger(notice.quantity) || notice.quantity < 1 || !Number.isFinite(notice.amountDue) || notice.amountDue < 0)
    return { status: "FAILED", reason: "INVALID_ORDER" };
  const text = [
    "✅ ORDER APPROVED — TICKETS ISSUED",
    `Name: ${cleanText(notice.attendeeName, 120) || "Not provided"}`,
    `Reference: ${notice.referenceCode}`,
    `Tickets: ${notice.quantity} total`,
    ...categoryLines(notice.categoryCounts),
    `Amount: LKR ${amountText(notice.amountDue)}`,
    `Verified by: ${cleanText(notice.verifierName, 120) || "Verifier"}`,
    `Approved: ${formatTimestamp()}`,
  ].join("\n");

  if (Number.isSafeInteger(notice.messageId) && notice.messageId! > 0) {
    const edited = await callTelegram(config.token, "editMessageText", {
      chat_id: notice.chatId || config.chatId,
      message_id: notice.messageId,
      text,
      link_preview_options: { is_disabled: true },
    });
    if ("ok" in edited) {
      await saveApprovedMessagePointer(env.DB, notice.orderId, notice.chatId || config.chatId, edited.messageId);
      return { status: "SENT", messageId: edited.messageId, edited: true };
    }
    if (!edited.editUnavailable) return edited;
  }
  const sent = await callTelegram(config.token, "sendMessage", {
    chat_id: config.chatId,
    text,
    disable_notification: false,
    link_preview_options: { is_disabled: true },
  });
  if (!("ok" in sent)) return sent;
  await saveApprovedMessagePointer(env.DB, notice.orderId, config.chatId, sent.messageId);
  return { status: "SENT", messageId: sent.messageId };
}

async function saveApprovedMessagePointer(db: D1Database | undefined, orderId: string, chatId: string, messageId: number): Promise<void> {
  if (!db) return;
  await db.prepare(
    "UPDATE orders SET telegram_chat_id = ?, telegram_message_id = ?, telegram_message_updated_at = datetime('now') WHERE id = ? AND status = 'APPROVED'",
  ).bind(chatId, messageId, orderId).run();
}

/** Called only after a successful UNDER_REVIEW write; cannot fail the customer response. */
export function schedulePendingOrderNotification(
  env: TelegramNotificationEnv,
  ctx: Pick<ExecutionContext, "waitUntil">,
  notice: PendingOrderNotice,
): void {
  if (env.TELEGRAM_NOTIFICATIONS_ENABLED !== "true") return;
  try {
    ctx.waitUntil(
      deliverPendingOrderNotification(env, notice).then((result) => {
        const record = { event: "telegram_order_notification", orderId: notice.orderId, ...result };
        if (result.status === "SENT") console.info(record);
        else if (result.status === "FAILED") {
          console.warn(record);
          reportErrorToHoneybadger(new Error("Telegram order notification failed"), env.HONEYBADGER_API_KEY, ctx,
            { action: "telegram_order_notification", orderId: notice.orderId, reason: result.reason, providerStatus: result.httpStatus },
            env.HONEYBADGER_ENVIRONMENT || "production");
        }
      }).catch(() => console.warn({ event: "telegram_order_notification", orderId: notice.orderId, status: "FAILED", reason: "UNEXPECTED_ERROR" })),
    );
  } catch {
    console.warn({ event: "telegram_order_notification", orderId: notice.orderId, status: "FAILED", reason: "BACKGROUND_UNAVAILABLE" });
  }
}
