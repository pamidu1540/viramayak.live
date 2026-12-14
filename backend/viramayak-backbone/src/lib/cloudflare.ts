// SPDX-License-Identifier: MPL-2.0
/**
 * Transactional email delivery and signed Google Sheets disaster-recovery sync.
 * Category quantities describe passes; optional historical seat metadata cannot
 * prevent a current order snapshot from being synchronized.
 */

export interface EmailAttachment {
  filename: string;
  content: string; // Base64 encoded string
}

export async function sendResendEmail(
  apiKey: string | undefined,
  {
    to,
    subject,
    html,
    attachments,
    idempotencyKey,
  }: {
    to: string;
    subject: string;
    html: string;
    attachments?: EmailAttachment[];
    idempotencyKey?: string;
  },
) {
  if (!apiKey) {
    throw new Error(
      `[Resend Email Error] Missing RESEND_API_KEY environment binding. Unable to dispatch email to: ${to}`,
    );
  }

  try {
    // Production sender with verified domain & reply-to support inbox
    const sender = "VIRAMAYAK 2026 <tickets@viramayak.live>";

    const payload: Record<string, any> = {
      from: sender,
      reply_to: "support@viramayak.live",
      to: [to.trim()],
      subject: subject.trim(),
      html,
    };
    if (attachments && attachments.length > 0) {
      payload.attachments = attachments.map((att) => ({
        filename: att.filename,
        content: att.content,
      }));
    }

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000), // 12-second timeout protection for transactional email dispatch
    });

    if (!res.ok) {
      const err = await res.text().catch(() => "HTTP Error");
      console.error("[Resend Error]", res.status, err);
      return { error: err };
    }

    return await res.json();
  } catch (err: any) {
    console.error("[Resend Fetch Error]", err?.message || err);
    return { error: err?.message || "Email dispatch failed" };
  }
}

/**
 * Google Forms & Google Sheets Live Parallel Disaster Recovery (DR) Sync
 * Logs high-level business transactions (who, when, what, where stored, who checked, decision)
 * directly into a Google Form and connected Google Sheet without blocking edge isolate execution.
 */
export interface GoogleFormLogEntry {
  eventId?: string;
  eventType:
    | "ORDER_RESERVED"
    | "ORDER_CREATED"
    | "ORDER_CANCELLED"
    | "ORDER_RESERVATION_FAILED"
    | "SLIP_SUBMITTED"
    | "SLIP_UPLOADED"
    | "SLIP_REUPLOAD"
    | "UPLOAD_FAILED"
    | "INSPECTION_LOCKED"
    | "LOCK_CONFLICT"
    | "ORDER_APPROVED"
    | "ORDER_REJECTED"
    | "ORDER_REVOKED"
    | "ORDER_EXPIRED"
    | "POS_TICKET_ISSUED";
  referenceCode: string;
  orderId: string;
  attendeeName: string;
  attendeePhone: string;
  attendeeEmail?: string;
  passDetails: string;
  totalAmount: number;
  slipKey?: string;
  verifier?: string;
  decisionNotes?: string;
  ticketTokens?: string;
  seats?: string[] | string;
  timestamp?: string;
}

async function signedAppsScriptFetch(
  endpoint: string,
  secret: string,
  method: "POST" | "GET",
  body = "",
  action = "",
  timeoutMs = 15000,
): Promise<Response> {
  const timestamp = String(Date.now());
  const nonce = crypto.randomUUID();
  const message =
    method === "POST"
      ? `POST\n${timestamp}\n${nonce}\n${body}`
      : `GET\n${action}\n${timestamp}\n${nonce}\n`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signatureBytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)),
  );
  const signature = btoa(Array.from(signatureBytes, (byte) => String.fromCharCode(byte)).join(""))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  const url = new URL(endpoint);
  url.searchParams.set("dr_ts", timestamp);
  url.searchParams.set("dr_nonce", nonce);
  url.searchParams.set("dr_sig", signature);
  if (method === "GET") url.searchParams.set("action", action);

  return fetch(url, {
    method,
    headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
    body: method === "POST" ? body : undefined,
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
  });
}

function parseAppsScriptResult(body: string): { success?: boolean; error?: string } {
  try {
    return JSON.parse(body) as { success?: boolean; error?: string };
  } catch {
    return { success: false, error: "Apps Script returned a non-JSON response" };
  }
}

/** Parse optional historical data without making it a sync prerequisite. */
export function optionalSeatMetadata(value: unknown): string[] {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return []; }
  }
  return Array.isArray(value)
    ? value.filter((seat): seat is string => typeof seat === "string" && Boolean(seat.trim()))
    : [];
}

export function syncTransactionToGoogleForm(
  env: {
    DB?: D1Database;
    GOOGLE_FORM_URL?: string;
    GOOGLE_FORM_HMAC_SECRET?: string;
    GOOGLE_FORM_FIELD_MAP?: string;
    GOOGLE_FORM_PAYLOAD_ENTRY?: string;
  },
  ctx: { waitUntil: (promise: Promise<any>) => void },
  entry: GoogleFormLogEntry,
) {
  const eventTime = entry.timestamp || new Date().toISOString();

  // Security Masking: Redact raw entrance tokens so plain tokens never leak into Google Sheets / console
  let safeTokens = entry.ticketTokens;
  if (safeTokens && safeTokens !== "N/A") {
    safeTokens = safeTokens
      .split(",")
      .map((t) => {
        const trimmed = t.trim();
        return trimmed.length > 8 ? `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}` : "***";
      })
      .join(", ");
  }

  const entryPayload = {
    ...entry,
    eventId: entry.eventId || crypto.randomUUID(),
    ticketTokens: safeTokens,
    seats: Array.isArray(entry.seats)
      ? entry.seats
      : typeof entry.seats === "string"
        ? [entry.seats]
        : undefined,
    timestamp: eventTime,
  };

  // Compact structured console output for free Cloudflare logging
  console.log(
    JSON.stringify({
      type: "DR_SYNC_ATTEMPT",
      eventId: entryPayload.eventId,
      event: entryPayload.eventType,
      time: eventTime,
    }),
  );

  // Non-blocking background worker task (0ms added to user request)
  const task = (async () => {
    // Every DR delivery carries the current D1 projection, including legacy
    // direct callers. Keep event notes separate from current-state metadata.
    if (env.DB) {
      try {
        const snapshot: any = await env.DB.prepare(
          `SELECT o.*, c.name AS category_name FROM orders o
          LEFT JOIN ticket_categories c ON c.id = o.category_id WHERE o.id = ?`,
        )
          .bind(entryPayload.orderId)
          .first();
        if (snapshot) {
          const items = JSON.parse(snapshot.items_json || "[]");
          const offerPrefix = items.some((item: { offer?: string }) => item?.offer === "15/16")
            ? "(15/16 Offer) " : "";
          Object.assign(entryPayload, {
            decisionNotes: offerPrefix && !entryPayload.decisionNotes?.startsWith(offerPrefix)
              ? offerPrefix + (entryPayload.decisionNotes || `Current order status: ${snapshot.status}`)
              : entryPayload.decisionNotes,
            orderStatus: snapshot.status,
            orderVersion: snapshot.version,
            snapshotUpdatedAt:
              String(snapshot.updated_at).replace(" ", "T") +
              (String(snapshot.updated_at).includes("Z") ? "" : "Z"),
            referenceCode: snapshot.reference_code,
            attendeeName: snapshot.attendee_name,
            attendeePhone: snapshot.attendee_phone || "",
            attendeeEmail: snapshot.attendee_email || "",
            totalAmount: snapshot.amount_due,
            seats: optionalSeatMetadata(snapshot.seat_numbers_json),
            slipKey: snapshot.slip_r2_key || "PENDING_UPLOAD",
            passDetails: items.length
              ? items
                  .map((item: any) => `${item.name || item.categoryId} x${item.quantity}`)
                  .join(", ")
              : `${snapshot.category_name} x${snapshot.quantity}`,
            snapshotDecisionNotes:
              offerPrefix + (snapshot.rejection_reason || `Current order status: ${snapshot.status}`),
            snapshotVerifier: snapshot.reviewed_by || "",
          });
        }
      } catch {
        console.error("[DR_SNAPSHOT_UNAVAILABLE]", { orderId: entryPayload.orderId });
      }
    }
    let syncStatus = "SKIPPED_NO_FORM_URL";
    let responseCode = 200;
    let errorMsg: string | null = null;

    const targetFormUrl =
      env.GOOGLE_FORM_URL ||
      "https://script.google.com/macros/s/AKfycbwxLvMtfnXoDMTsQ824CuYB1N0aG-6cI9cKj3QU6Ten3dn6Nfo-6Hm59HgXvsY5ZiVZ9A/exec";
    if (targetFormUrl) {
      try {
        const bodyParams = new URLSearchParams();

        let requestBody: BodyInit;
        let contentType: string;

        if (targetFormUrl.includes("/macros/s/")) {
          // Apps Script web apps authenticate the exact JSON body with a short-lived HMAC.
          requestBody = JSON.stringify(entryPayload);
          contentType = "application/json";
        } else {
          // Standard Google Forms formResponse Endpoint
          if (env.GOOGLE_FORM_FIELD_MAP) {
            try {
              const fieldMap = JSON.parse(env.GOOGLE_FORM_FIELD_MAP);
              for (const [key, fieldName] of Object.entries(fieldMap)) {
                if ((entryPayload as any)[key] !== undefined) {
                  bodyParams.append(fieldName as string, String((entryPayload as any)[key]));
                }
              }
            } catch (mapErr) {
              console.warn("[Google Form Map Parse Warning]", mapErr);
            }
          }

          if (!bodyParams.toString()) {
            const singleEntryKey = env.GOOGLE_FORM_PAYLOAD_ENTRY || "entry.1";
            bodyParams.append(singleEntryKey, JSON.stringify(entryPayload));
          }

          requestBody = bodyParams.toString();
          contentType = "application/x-www-form-urlencoded";
        }

        const isAppsScript = targetFormUrl.includes("/macros/s/");
        if (
          isAppsScript &&
          (!env.GOOGLE_FORM_HMAC_SECRET || env.GOOGLE_FORM_HMAC_SECRET.length < 32)
        ) {
          throw new Error(
            "GOOGLE_FORM_HMAC_SECRET must contain at least 32 characters; refusing unsigned Apps Script request",
          );
        }
        const res = isAppsScript
          ? await signedAppsScriptFetch(
              targetFormUrl,
              env.GOOGLE_FORM_HMAC_SECRET!,
              "POST",
              String(requestBody),
            )
          : await fetch(targetFormUrl, {
              method: "POST",
              headers: { "Content-Type": contentType },
              body: requestBody,
              redirect: "follow",
              signal: AbortSignal.timeout(15000),
            });

        responseCode = res.status;
        if (isAppsScript) {
          const contentType = res.headers.get("Content-Type") || "";
          const requiresGoogleAccess = res.status === 401 || res.status === 403 ||
            (res.ok && contentType.toLowerCase().includes("text/html"));
          const result = requiresGoogleAccess
            ? { error: "Apps Script returned an access error or HTML. Check the existing web app deployment and its access settings." }
            : parseAppsScriptResult(await res.text());
          syncStatus =
            res.ok && result.success === true
              ? "SYNCED"
              : requiresGoogleAccess
                ? "CONFIGURATION_ERROR"
              : result.error === "Busy; retry later"
                ? "NETWORK_ERROR"
                : "REMOTE_ERROR";
          if (syncStatus !== "SYNCED") errorMsg = result.error || `Apps Script HTTP ${res.status}`;
        } else {
          syncStatus = res.ok ? "SYNCED" : `HTTP_${res.status}`;
          if (!res.ok) errorMsg = await res.text().catch(() => "HTTP Error");
        }
      } catch (postErr: any) {
        const message = postErr instanceof Error ? postErr.message : String(postErr);
        syncStatus = message.includes("GOOGLE_FORM_HMAC_SECRET")
          ? "CONFIGURATION_ERROR"
          : "NETWORK_ERROR";
        responseCode = 500;
        errorMsg = message || "Unknown error";
        console.error("[Google Form DR Sync Error]", postErr);
      }
    }

    // Record in D1 dr_sync_logs table for health monitoring
    if (env.DB) {
      try {
        await env.DB.prepare(
          `
            INSERT INTO dr_sync_logs (event_type, order_id, payload, status, response_code, error_message, created_at)
            VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
          `,
        )
          .bind(
            entryPayload.eventType,
            entryPayload.orderId,
            JSON.stringify({
              eventId: entryPayload.eventId,
              eventType: entryPayload.eventType,
              referenceCode: (entryPayload as any).referenceCode || entryPayload.referenceCode,
              orderId: entryPayload.orderId,
              attendeeName: (entryPayload as any).attendeeName || entryPayload.attendeeName,
              totalAmount: (entryPayload as any).totalAmount || entryPayload.totalAmount,
              status: syncStatus,
              verifier: (entryPayload as any).verifier || (entryPayload as any).snapshotVerifier,
              reason:
                (entryPayload as any).decisionNotes || (entryPayload as any).snapshotDecisionNotes,
            }),
            syncStatus,
            responseCode,
            errorMsg,
          )
          .run();
      } catch (dbErr: any) {
        console.error("[dr_sync_logs Insert Error]", dbErr);
      }
    }

    // Short bounded retry; longer delays belong in a durable queue, not waitUntil.
    if (syncStatus === "NETWORK_ERROR" && env.DB) {
      await new Promise<void>((resolve) => setTimeout(resolve, 1000)).catch(() => {});
      try {
        const retryBody = JSON.stringify({ ...entryPayload, _isRetry: true });
        const isAppsScript = targetFormUrl.includes("/macros/s/");
        if (
          isAppsScript &&
          (!env.GOOGLE_FORM_HMAC_SECRET || env.GOOGLE_FORM_HMAC_SECRET.length < 32)
        ) {
          throw new Error("GOOGLE_FORM_HMAC_SECRET must contain at least 32 characters");
        }
        const retryRes = isAppsScript
          ? await signedAppsScriptFetch(
              targetFormUrl,
              env.GOOGLE_FORM_HMAC_SECRET!,
              "POST",
              retryBody,
              "",
              15000,
            )
          : await fetch(targetFormUrl, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: retryBody,
              redirect: "follow",
              signal: AbortSignal.timeout(15000),
            });
        const retryResult = isAppsScript ? parseAppsScriptResult(await retryRes.text()) : null;
        const retrySucceeded = retryRes.ok && (!isAppsScript || retryResult?.success === true);
        const retryStatus = retrySucceeded ? "SYNCED" : `HTTP_${retryRes.status}`;
        syncStatus = retryStatus;
        const retryCode = retryRes.status;
        console.log("[DR Retry]", retryStatus, "for order", entryPayload.orderId);
        await env.DB.prepare(
          `
            INSERT INTO dr_sync_logs (event_type, order_id, payload, status, response_code, error_message, created_at)
            VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
          `,
        )
          .bind(
            entryPayload.eventType + "_RETRY",
            entryPayload.orderId,
            JSON.stringify({
              eventId: entryPayload.eventId,
              eventType: entryPayload.eventType,
              referenceCode: (entryPayload as any).referenceCode || entryPayload.referenceCode,
              orderId: entryPayload.orderId,
              attendeeName: (entryPayload as any).attendeeName || entryPayload.attendeeName,
              totalAmount: (entryPayload as any).totalAmount || entryPayload.totalAmount,
              status: retryStatus,
              verifier: (entryPayload as any).verifier || (entryPayload as any).snapshotVerifier,
              reason:
                (entryPayload as any).decisionNotes || (entryPayload as any).snapshotDecisionNotes,
            }),
            retryStatus,
            retryCode,
            retrySucceeded ? null : retryResult?.error || "Retry attempt",
          )
          .run()
          .catch((e: any) => console.error("[DR Retry Log Error]", e));
      } catch (retryErr: any) {
        console.error("[DR Retry Error]", retryErr?.message);
      }
    }
    return { synced: syncStatus === "SYNCED", status: syncStatus };
  })();
  ctx.waitUntil(task);
  return task;
}
