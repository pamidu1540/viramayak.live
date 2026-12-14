// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK 2026 - Bundled Task Queue Consumer
 * Processes asynchronous emails, DR syncs, and Gemini OCR jobs with automatic retries.
 */

import { sendResendEmail, syncTransactionToGoogleForm } from "../lib/cloudflare";
import {
  generateEmailHtml,
  generateRejectionEmailHtml,
  generateTicketPdf,
  TicketOrderInfo,
  IssuedTicketInfo,
  RejectionEmailOptions,
} from "../engines/ticket-pass-engine";
import { runGeminiVisionOcr } from "../lib/ocr";
import { reportErrorToHoneybadger } from "../lib/honeybadger";
import { prepareOutboxTask } from "../lib/task-outbox";
import { deliverPendingOrderNotification } from "../lib/telegram-notifications";

declare const Buffer: {
  from(
    data: Uint8Array | ArrayBuffer | string,
    encoding?: string,
  ): {
    toString(encoding?: string): string;
  };
};

export interface BundledTaskMessage {
  eventId: string;
  eventType:
    | "ORDER_CREATED"
    | "SLIP_UPLOADED"
    | "ORDER_APPROVED"
    | "ORDER_REJECTED"
    | "ORDER_CANCELLED"
    | "POS_TICKET_ISSUED"
    | "ORDER_EXPIRED";
  orderId: string;
  payload: {
    order?: any;
    slipKey?: string;
    receiptReplaced?: boolean;
    emailData?: {
      recipient: string;
      template: "CONFIRMATION" | "REJECTION_GRACE" | "REJECTION_INSTANT";
      subject: string;
      orderInfo: TicketOrderInfo;
      tickets?: IssuedTicketInfo[];
      rejectionOptions?: RejectionEmailOptions;
    };
    drSyncPayload?: any;
  };
  actions: Array<"DISPATCH_EMAIL" | "SYNC_DR" | "RUN_SLIP_OCR" | "SEND_TELEGRAM_PENDING">;
  timestamp: number;
}

export async function processBundledTask(
  message: BundledTaskMessage,
  env: any,
  ctx?: { waitUntil: (promise: Promise<any>) => void },
): Promise<void> {
  if (!env.DB) throw new Error("Background task storage is unavailable");
  if (
    !message?.eventId ||
    !Array.isArray(message.actions) ||
    !message.actions.length ||
    message.actions.some(
      (action) => !["DISPATCH_EMAIL", "SYNC_DR", "RUN_SLIP_OCR", "SEND_TELEGRAM_PENDING"].includes(action),
    )
  ) {
    throw new Error("Invalid background task");
  }
  await prepareOutboxTask(env.DB, message).run();
  const lease = crypto.randomUUID();
  const claim = await env.DB.prepare(
    `UPDATE background_tasks SET status = 'RUNNING', lease_id = ?,
      lease_until = datetime('now', '+5 minutes'), attempts = attempts + 1
    WHERE event_id = ? AND status IN ('PENDING','RETRY','RUNNING') AND attempts < 8
      AND (lease_until IS NULL OR datetime(lease_until) <= datetime('now'))`,
  )
    .bind(lease, message.eventId)
    .run();
  if (!claim.meta.changes) return;
  try {
    const retained: any = await env.DB.prepare(
      "SELECT message, attempts FROM background_tasks WHERE event_id = ? AND lease_id = ?",
    )
      .bind(message.eventId, lease)
      .first();
    if (!retained) throw new Error("Background task lease was lost");
    const canonical = JSON.parse(retained.message) as BundledTaskMessage;
    if (
      canonical.eventId !== message.eventId ||
      canonical.orderId !== message.orderId ||
      !canonical.payload ||
      !Array.isArray(canonical.actions) ||
      canonical.actions.some(
        (action) => !["DISPATCH_EMAIL", "SYNC_DR", "RUN_SLIP_OCR", "SEND_TELEGRAM_PENDING"].includes(action),
      )
    ) {
      throw new Error("Retained task is invalid");
    }
    message = canonical;
    const actionFailures: unknown[] = [];
    for (const action of [...new Set(message.actions)]) {
      try {
        const receipt = await env.DB.prepare(
          "SELECT 1 FROM background_task_actions WHERE event_id = ? AND action = ?",
        )
          .bind(message.eventId, action)
          .first();
        if (receipt) continue;
        if (action === "DISPATCH_EMAIL" && !message.payload.emailData)
          throw new Error("Email payload is missing");
        if (action === "RUN_SLIP_OCR" && (!message.payload.slipKey || !env.BUCKET))
          throw new Error("OCR configuration is missing");
        if (action === "SYNC_DR" && !message.payload.drSyncPayload)
          throw new Error("DR payload is missing");
        if (action === "SEND_TELEGRAM_PENDING" && !message.payload.slipKey)
          throw new Error("Telegram receipt payload is missing");
        // The shared DR helper loads one canonical snapshot immediately before signing.
        await processTaskActions({ ...message, actions: [action] }, env, ctx, Number(retained.attempts));
        await env.DB.prepare(
          "INSERT OR IGNORE INTO background_task_actions (event_id, action) VALUES (?, ?)",
        )
          .bind(message.eventId, action)
          .run();
      } catch (error) {
        actionFailures.push(error);
        console.error("[OUTBOX_ACTION_FAILED]", { eventId: message.eventId, action });
      }
    }
    if (actionFailures.length) {
      const failure = new AggregateError(actionFailures, "One or more background actions failed");
      if (actionFailures.every(error => error instanceof Error && error.name === "OcrRetryPending")) failure.name = "OcrRetryPending";
      if (actionFailures.every(error => error instanceof Error && error.name === "TelegramRetryPending")) failure.name = "TelegramRetryPending";
      throw failure;
    }
    await env.DB.prepare(
      "UPDATE background_tasks SET status = 'DONE', completed_at = datetime('now'), lease_id = NULL, lease_until = NULL WHERE event_id = ? AND lease_id = ?",
    )
      .bind(message.eventId, lease)
      .run();
  } catch (error) {
    await env.DB.prepare(
      `UPDATE background_tasks SET status = CASE WHEN attempts >= 8 THEN 'FAILED' ELSE 'RETRY' END,
      lease_id = NULL, lease_until = NULL, last_error = 'Background actions failed; inspect action receipts',
      next_attempt_at = datetime('now', '+' || min(1800, 60 * (1 << min(attempts, 5))) || ' seconds')
      WHERE event_id = ? AND lease_id = ?`,
    )
      .bind(message.eventId, lease)
      .run();
    throw error;
  }
}

async function processTaskActions(
  message: BundledTaskMessage,
  env: any,
  ctx?: { waitUntil: (promise: Promise<any>) => void },
  taskAttempt = 1,
): Promise<void> {
  const { actions, payload, orderId } = message;
  const failures: unknown[] = [];

  if (actions.includes("SEND_TELEGRAM_PENDING") && payload.slipKey) {
    try {
      await deliverPendingOrderNotification(env, orderId, payload.slipKey, payload.receiptReplaced === true);
    } catch (error) {
      const retrying = new Error("Telegram receipt notification will be retried");
      retrying.name = taskAttempt < 8 ? "TelegramRetryPending" : "TelegramRetriesExhausted";
      failures.push(retrying);
      console.warn("[Queue Consumer] Pending Telegram notification delivery failed.", { orderId, attempt: taskAttempt });
      if (taskAttempt >= 8) {
        reportErrorToHoneybadger(
          new Error("Telegram order notification retries exhausted"),
          env.HONEYBADGER_API_KEY,
          ctx,
          { type: "TELEGRAM_ORDER_NOTIFICATION_RETRIES_EXHAUSTED", eventId: message.eventId, orderId, attempts: taskAttempt },
          env.HONEYBADGER_ENVIRONMENT || "production",
        );
      }
    }
  }

  // 1. Asynchronous Email Dispatch with PDF Generation
  if (actions.includes("DISPATCH_EMAIL") && payload.emailData) {
    const email = payload.emailData;
    try {
      await (async () => {
        if (email.template !== "CONFIRMATION") {
          const current: any = await env.DB.prepare(
            "SELECT status, rejection_grace_until FROM orders WHERE id = ?",
          )
            .bind(orderId)
            .first();
          // A delayed rejection message must not notify a customer after approval or reupload.
          const required = email.template === "REJECTION_GRACE" ? "REJECTED_GRACE" : "REJECTED";
          if (
            !current ||
            current.status !== required ||
            (required === "REJECTED_GRACE" &&
              new Date(
                String(current.rejection_grace_until).replace(" ", "T") +
                  (String(current.rejection_grace_until).includes("Z") ? "" : "Z"),
              ).getTime() <= Date.now())
          )
            return;
        }
        // Safeguard 2: Idempotency check to prevent duplicate ticket pass and email generation on retries
        if (email.template === "CONFIRMATION" && env.DB) {
          try {
            const alreadySent: any = await env.DB.prepare(
              "SELECT id FROM dr_sync_logs WHERE order_id = ? AND event_type = 'EMAIL_CONFIRMATION_SENT' LIMIT 1",
            )
              .bind(orderId)
              .first();

            if (alreadySent) {
              console.log(
                `[Queue Consumer] Confirmation email already sent for order ${orderId}. Skipping duplicate dispatch (Idempotency Guard).`,
              );
              return;
            }
          } catch (checkErr) {
            console.warn("[Queue Consumer] Error checking email idempotency:", checkErr);
          }
        }

        let emailHtml = "";
        let pdfAttachment: { filename: string; content: string } | undefined;

        if (email.template === "CONFIRMATION" && email.orderInfo) {
          // Print and download read issued_tickets from D1. Build the attachment
          // from those same committed rows, rather than a queue payload snapshot.
          if (!env.DB) throw new Error("Ticket database is unavailable for confirmation email");
          const order: any = await env.DB.prepare(
            `SELECT o.reference_code, o.attendee_name, o.quantity, o.amount_due,
                    o.created_at, o.status, c.name AS category_name
             FROM orders o LEFT JOIN ticket_categories c ON c.id = o.category_id
             WHERE o.id = ?`,
          )
            .bind(orderId)
            .first();
          if (!order || order.status !== "APPROVED") {
            throw new Error("Confirmation email requires a committed approved order");
          }
          const { results } = await env.DB.prepare(
            `SELECT t.id, t.ticket_token, t.attendee_name, t.category_id,
                    t.hmac_signature, t.is_used, t.seat_number,
                    c.name AS category_name, COALESCE(t.unit_price, c.price) AS price
             FROM issued_tickets t
             LEFT JOIN ticket_categories c ON c.id = t.category_id
             WHERE t.order_id = ? ORDER BY t.rowid ASC`,
          )
            .bind(orderId)
            .all();
          const tickets = (results || []) as IssuedTicketInfo[];
          if (tickets.length === 0 || tickets.length !== Number(order.quantity)) {
            throw new Error("Confirmation email ticket count does not match the approved order");
          }
          const orderInfo: TicketOrderInfo = {
            reference_code: order.reference_code,
            attendee_name: order.attendee_name,
            category_name: order.category_name,
            quantity: order.quantity,
            amount_due: order.amount_due,
            created_at: order.created_at,
          };
          emailHtml = generateEmailHtml(orderInfo, tickets);
          const pdfBytes = await generateTicketPdf(orderInfo, tickets);
          const base64Pdf =
            typeof Buffer !== "undefined" && Buffer.from
              ? Buffer.from(pdfBytes).toString("base64")
              : btoa(
                  Array.from(pdfBytes)
                    .map((b) => String.fromCharCode(b))
                    .join(""),
                );

          pdfAttachment = {
            filename: `VIRAMAYAK_2026_Tickets_${orderInfo.reference_code}.pdf`,
            content: base64Pdf,
          };
        } else if (email.template === "REJECTION_GRACE" && email.rejectionOptions) {
          emailHtml = generateRejectionEmailHtml({
            ...email.rejectionOptions,
            rejection_type: "GRACE_PERIOD",
          });
        } else if (email.template === "REJECTION_INSTANT" && email.rejectionOptions) {
          emailHtml = generateRejectionEmailHtml({
            ...email.rejectionOptions,
            rejection_type: "INSTANT_RELEASE",
          });
        }

        if (!emailHtml || !email.recipient || !env.RESEND_API_KEY) {
          throw new Error("Email task is missing its template, recipient, or RESEND_API_KEY");
        }
        {
          const emailResult: any = await sendResendEmail(env.RESEND_API_KEY, {
            to: email.recipient,
            subject: email.subject,
            html: emailHtml,
            attachments: pdfAttachment ? [pdfAttachment] : undefined,
            idempotencyKey:
              email.template === "CONFIRMATION"
                ? `confirmation/${orderId}`
                : `email/${message.eventId}`,
          });

          if (!emailResult?.error && email.template === "CONFIRMATION" && env.DB) {
            try {
              await env.DB.prepare(
                `INSERT INTO dr_sync_logs (event_type, order_id, payload, status, response_code, created_at)
                 VALUES ('EMAIL_CONFIRMATION_SENT', ?, ?, 'SUCCESS', 200, datetime('now'))`,
              )
                .bind(orderId, JSON.stringify({ recipient: email.recipient }))
                .run();
            } catch {}
          }

          if (emailResult?.error && env.DB) {
            try {
              await env.DB.prepare(
                `
                  INSERT INTO dr_sync_logs (event_type, order_id, payload, status, response_code, error_message, created_at)
                  VALUES ('EMAIL_DISPATCH_FAILED', ?, ?, 'FAILED', 500, ?, datetime('now'))
                `,
              )
                .bind(
                  orderId,
                  JSON.stringify({
                    to: email.recipient,
                    ref: email.orderInfo?.reference_code,
                  }),
                  String(emailResult.error),
                )
                .run();
            } catch {}
          }
          if (emailResult?.error) throw new Error("Email provider rejected the dispatch");
        }
      })();
    } catch (emailErr) {
      console.error(`[Queue Consumer] Email dispatch failed for order ${orderId}.`);
      failures.push(emailErr);
    }
  }

  // 2. Google Forms / Sheets Disaster Recovery Sync
  if (actions.includes("SYNC_DR") && payload.drSyncPayload) {
    try {
      const result = await syncTransactionToGoogleForm(
        env,
        { waitUntil() {} },
        {
          ...payload.drSyncPayload,
          eventId: payload.drSyncPayload.eventId || message.eventId,
          timestamp: payload.drSyncPayload.timestamp || new Date(message.timestamp).toISOString(),
        },
      );
      if (!result.synced) throw new Error(`DR sync failed: ${result.status}`);
    } catch (drErr) {
      console.warn(`[Queue Consumer] DR sync attempt failed for order ${orderId}:`, drErr);
      failures.push(drErr);
    }
  }

  // 3. Bank Slip Gemini Vision OCR
  if (actions.includes("RUN_SLIP_OCR") && payload.slipKey && env.BUCKET && env.DB) {
    try {
      const current = await env.DB.prepare("SELECT status, slip_r2_key FROM orders WHERE id = ?").bind(orderId).first();
      if (!current || current.slip_r2_key !== payload.slipKey ||
          !["UNDER_REVIEW", "REJECTED_GRACE"].includes(current.status)) return;
      const slipObj = await env.BUCKET.get(payload.slipKey);
      if (!slipObj) throw new Error("The slip object is missing; OCR cannot complete");
      if (slipObj) {
        const slipBuffer = await slipObj.arrayBuffer();
        const ocrResult = await runGeminiVisionOcr(
          env.GEMINI_API_KEY,
          "bank_slip",
          slipBuffer,
          slipObj.httpMetadata?.contentType || "image/jpeg",
          env.HONEYBADGER_API_KEY,
          ctx,
          env.HONEYBADGER_ENVIRONMENT || "production",
        );
        if (!ocrResult?.raw_text) throw new Error("OCR returned no usable result");
        if (ocrResult?.raw_text) {
          const ocrText = JSON.stringify(ocrResult);
          const saved = await env.DB.prepare(
            `UPDATE orders SET version = version + 1, slip_ocr_text = ?, updated_at = datetime('now') WHERE id = ? AND slip_r2_key = ? AND status IN ('UNDER_REVIEW','REJECTED_GRACE')`,
          )
            .bind(ocrText, orderId, payload.slipKey)
            .run();
          if (!saved.meta.changes) return;
        }
        if (ocrResult.fallback && ocrResult.retryable) {
          if (taskAttempt < 4) {
            const pending = new Error("Receipt reading temporarily unavailable; durable retry scheduled.");
            pending.name = "OcrRetryPending";
            throw pending;
          }
          reportErrorToHoneybadger(
            new Error("Receipt OCR retries exhausted; manual review remains available."),
            env.HONEYBADGER_API_KEY, ctx,
            { type: "OCR_RETRIES_EXHAUSTED", orderId, eventId: message.eventId, attempts: taskAttempt },
            env.HONEYBADGER_ENVIRONMENT || "production",
          );
        }
      }
    } catch (ocrErr) {
      failures.push(ocrErr);
      console.error(`[Queue Consumer] Slip OCR failed for order ${orderId}.`);
      if (!(ocrErr instanceof Error && ocrErr.name === "OcrRetryPending")) reportErrorToHoneybadger(
        ocrErr,
        env.HONEYBADGER_API_KEY,
        ctx,
        {
          type: "QUEUE_SLIP_OCR_FAILURE",
          eventId: message.eventId,
          orderId,
        },
        env.HONEYBADGER_ENVIRONMENT || "production",
      );
    }
  }

  if (failures.length) {
    const failure = new AggregateError(failures, "Background task actions failed");
    if (failures.every(error => error instanceof Error && error.name === "OcrRetryPending")) failure.name = "OcrRetryPending";
    if (failures.every(error => error instanceof Error && error.name === "TelegramRetryPending")) failure.name = "TelegramRetryPending";
    throw failure;
  }
}

export async function handleQueueBatch(
  batch: MessageBatch<BundledTaskMessage>,
  env: any,
  ctx?: { waitUntil: (promise: Promise<any>) => void },
): Promise<void> {
  for (let offset = 0; offset < batch.messages.length; offset += 3) {
    await Promise.all(
      batch.messages.slice(offset, offset + 3).map(async (message) => {
        try {
          await processBundledTask(message.body, env, ctx);
          message.ack();
        } catch (err) {
          console.error(
            `[Queue] Failed to process message ${message.id} (attempt ${message.attempts}).`,
          );
          if (message.attempts >= 3 && !(err instanceof Error && ["OcrRetryPending", "TelegramRetryPending", "TelegramRetriesExhausted"].includes(err.name))) {
            reportErrorToHoneybadger(
              err,
              env.HONEYBADGER_API_KEY,
              ctx,
              {
                type: "QUEUE_MESSAGE_FAILURE",
                messageId: message.id,
                eventId: message.body?.eventId,
                eventType: message.body?.eventType,
                orderId: message.body?.orderId,
                attempt: message.attempts,
              },
              env.HONEYBADGER_ENVIRONMENT || "production",
            );
          }
          message.retry({
            delaySeconds: Math.min(300, 15 * 2 ** Math.min(message.attempts - 1, 5)),
          });
        }
      }),
    );
  }
}
