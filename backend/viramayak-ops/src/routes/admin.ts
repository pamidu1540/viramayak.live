// SPDX-License-Identifier: MPL-2.0
import { reportRequestError } from "../lib/honeybadger";
/**
 * VIRAMAYAK 2026 - Admin Orders & Verification Route Module
 * Uses staff review leases and guarded D1 transactions for approval/rejection.
 * New passes follow persisted category quantities and do not require seat labels.
 * DO notifications mirror committed decisions; outbox tasks retain OCR/DR/email work.
 */

import { generateTicketHmac, generateSecondarySecurityKey, generateCsprngId } from "../lib/crypto";
import { assertBookedCategoryCounts } from "../lib/ticket-allocation";
import { syncTransactionToGoogleForm } from "../lib/cloudflare";
import { runGeminiVisionOcr } from "../lib/ocr";
import { dispatchBundledTask } from "../lib/queue-producer";
import { BundledTaskMessage } from "../queue/consumer";
import { parseJsonLimited } from "../lib/validation";
import { prepareOutboxTask } from "../lib/task-outbox";
import { assertPreviousWrite, isAtomicWriteConflict } from "../lib/atomic-write";
import { COCKPIT_ORDER_SCOPE, COCKPIT_ACTIVITY_SCOPE } from "../lib/cockpit-scope";
import { notifyOrderApproved, notifyOrderRejected } from "../lib/telegram-notifications";
import {
  generateEmailHtml,
  generateTicketPdf,
  MAX_TICKET_PDF_COUNT,
  type IssuedTicketInfo,
  type TicketOrderInfo,
} from "../engines/ticket-pass-engine";

type OrderPreviewData = {
  orderInfo: TicketOrderInfo;
  quantity: number;
  status: string;
  isComplimentary: boolean;
  previewTickets: IssuedTicketInfo[];
};

async function loadOrderPreviewData(env: any, orderId: string): Promise<
  | OrderPreviewData
  | { error: string; status: number }
> {
  const order: any = await env.DB.prepare(`
    SELECT o.id, o.status, o.reference_code, o.attendee_name, o.category_id,
           c.name AS category_name, o.quantity, o.amount_due, o.created_at, o.items_json,
           o.bank_tx_ref
    FROM orders o
    LEFT JOIN ticket_categories c ON c.id = o.category_id
    WHERE o.id = ? AND (${COCKPIT_ORDER_SCOPE})
    LIMIT 1
  `).bind(orderId).first();
  if (!order) return { error: "This order is no longer available.", status: 404 };

  const quantity = Number(order.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20)
    return { error: "Ticket details are unavailable for this order.", status: 409 };

  let breakdown: Array<{ categoryId: string; quantity: number; attendeeName: string }> = [];
  if (order.items_json) {
    const items = JSON.parse(String(order.items_json));
    if (!Array.isArray(items) || items.length < 1 || items.length > 20)
      return { error: "Ticket details are unavailable for this order.", status: 409 };
    breakdown = items.map((item: any) => ({
      categoryId: typeof item?.categoryId === "string" && item.categoryId.trim()
        ? item.categoryId.trim()
        : String(order.category_id || "cat_std"),
      quantity: Number(item?.quantity),
      attendeeName: typeof item?.attendeeName === "string"
        ? item.attendeeName
        : String(order.attendee_name || ""),
    }));
  } else {
    breakdown = [{
      categoryId: String(order.category_id || "cat_std"),
      quantity,
      attendeeName: String(order.attendee_name || ""),
    }];
  }

  const expanded = breakdown.flatMap((item) =>
    Number.isInteger(item.quantity) && item.quantity > 0 && item.quantity <= 20
      ? Array.from({ length: item.quantity }, () => item)
      : [],
  );
  if (expanded.length !== quantity || breakdown.some((item) => !/^cat_[a-z0-9_]{1,40}$/.test(item.categoryId)))
    return { error: "Ticket details are unavailable for this order.", status: 409 };

  const categoryIds = [...new Set(breakdown.map((item) => item.categoryId))];
  const { results: categories } = await env.DB.prepare(
    `SELECT id, name, price FROM ticket_categories WHERE id IN (${categoryIds.map(() => "?").join(",")})`,
  ).bind(...categoryIds).all();
  const categoryMap = new Map((categories || []).map((category: any) => [String(category.id), category]));
  if (breakdown.some((item) => !categoryMap.has(item.categoryId)))
    return { error: "A ticket category is unavailable for this order.", status: 409 };

  const orderInfo: TicketOrderInfo = {
    reference_code: String(order.reference_code),
    attendee_name: String(order.attendee_name || ""),
    category_id: String(order.category_id || breakdown[0].categoryId),
    category_name: String(order.category_name || ""),
    quantity,
    amount_due: Number(order.amount_due) || 0,
    created_at: String(order.created_at || ""),
  };
  const previewTickets = expanded.map((item, index) => {
    const category: any = categoryMap.get(item.categoryId);
    return {
      id: `preview-${index + 1}`,
      ticket_token: `PREVIEW_ONLY_${index + 1}`,
      hmac_signature: "NOT_A_VALID_SIGNATURE",
      category_id: item.categoryId,
      category_name: String(category.name),
      attendee_name: item.attendeeName || orderInfo.attendee_name,
      price: order.bank_tx_ref === "POS_COMPLIMENTARY" ? 0 : Number(category.price) || 0,
    } satisfies IssuedTicketInfo;
  });

  return {
    orderInfo,
    quantity,
    status: String(order.status || ""),
    isComplimentary: order.bank_tx_ref === "POS_COMPLIMENTARY",
    previewTickets,
  };
}

export interface AdminRouteContext {
  request: Request;
  env: any;
  ctx: ExecutionContext;
  url: URL;
  isFullyUnlocked: boolean;
  isGate2Passed: boolean;
  zeroTrustEmail?: string;
  secretKey: string;
  CORS_HEADERS: Record<string, string>;
  jsonResponse: (data: unknown, status?: number, extraHeaders?: Record<string, string>) => Response;
  adminJsonResponse: (
    data: unknown,
    status?: number,
    extraHeaders?: Record<string, string>,
  ) => Response;
}

export async function handleAdminRoutes(context: AdminRouteContext): Promise<Response | null> {
  const {
    request,
    env,
    ctx,
    url,
    isFullyUnlocked,
    zeroTrustEmail,
    secretKey,
    CORS_HEADERS,
    jsonResponse,
    adminJsonResponse,
  } = context;

  // Admin order apis (protected by Dual-Gate)
  if (url.pathname === "/api/admin/background-tasks" && request.method === "GET") {
    if (!isFullyUnlocked)
      return adminJsonResponse({ error: "Sign in to your staff workspace to continue." }, 403);
    if (!env.DB)
      return adminJsonResponse(
        { error: "This service is temporarily unavailable. Please try again." },
        503,
      );
    const { results } = await env.DB.prepare(
      "SELECT status, COUNT(*) AS count, MIN(created_at) AS oldest_created_at FROM background_tasks GROUP BY status",
    ).all();
    return adminJsonResponse({ tasks: results || [] });
  }
  if (url.pathname.startsWith("/api/admin/orders/")) {
    if (!isFullyUnlocked) {
      return adminJsonResponse({ error: "Sign in to your staff workspace to continue." }, 403);
    }

    // GET /api/admin/orders/email-preview?orderId=...
    // Render the same confirmation template used by the mail queue. This is a
    // preview only: it does not enqueue work, issue passes, or contact Resend.
    if (url.pathname === "/api/admin/orders/email-preview" && request.method === "GET") {
      if (!env.DB) return adminJsonResponse({ error: "Email preview is unavailable." }, 503);
      const orderId = (url.searchParams.get("orderId") || "").trim();
      if (!/^ord_(?:pos_)?[A-Za-z0-9_-]{8,64}$/.test(orderId))
        return adminJsonResponse({ error: "Select an order to preview." }, 400);

      try {
        const prepared = await loadOrderPreviewData(env, orderId);
        if ("error" in prepared) return adminJsonResponse({ error: prepared.error }, prepared.status);
        return adminJsonResponse({
          subject: `Official Admission Passes: VIRAMAYAK 2026 (Ref: ${prepared.orderInfo.reference_code})`,
          html: generateEmailHtml(prepared.orderInfo, prepared.previewTickets),
        }, 200, { "Cache-Control": "no-store" });
      } catch (error) {
        reportRequestError(error, env, ctx, request, "cockpit_email_preview");
        return adminJsonResponse({ error: "Could not prepare this email preview." }, 500);
      }
    }

    // GET /api/admin/orders/ticket-preview?orderId=...
    // Uses the production A4 PDF engine, but marks sample passes and their QR
    // credentials invalid when the order has not been issued yet.
    if (url.pathname === "/api/admin/orders/ticket-preview" && request.method === "GET") {
      if (!env.DB) return adminJsonResponse({ error: "Ticket preview is unavailable." }, 503);
      const orderId = (url.searchParams.get("orderId") || "").trim();
      if (!/^ord_(?:pos_)?[A-Za-z0-9_-]{8,64}$/.test(orderId))
        return adminJsonResponse({ error: "Select an order to preview." }, 400);

      try {
        const prepared = await loadOrderPreviewData(env, orderId);
        if ("error" in prepared) return adminJsonResponse({ error: prepared.error }, prepared.status);

        const { results: issuedResults } = await env.DB.prepare(`
          SELECT t.id, t.ticket_token, t.attendee_name, t.category_id,
                 t.hmac_signature, t.is_used, t.seat_number,
                 c.name AS category_name, COALESCE(t.unit_price, c.price) AS price
          FROM issued_tickets t
          LEFT JOIN ticket_categories c ON c.id = t.category_id
          WHERE t.order_id = ? ORDER BY t.rowid ASC
        `).bind(orderId).all();
        const issuedTickets = (issuedResults || []) as IssuedTicketInfo[];
        if (prepared.status === "APPROVED" && issuedTickets.length !== prepared.quantity)
          return adminJsonResponse({ error: "Issued passes are incomplete; preview is unavailable." }, 409);
        if (prepared.status !== "APPROVED" && issuedTickets.length > 0)
          return adminJsonResponse({ error: "This order has passes but is not approved; preview is unavailable." }, 409);
        if (issuedTickets.length > MAX_TICKET_PDF_COUNT)
          return adminJsonResponse({ error: "This order has too many passes for one preview." }, 413);

        const isSample = prepared.status !== "APPROVED";
        const renderedTickets = isSample
          ? prepared.previewTickets
          : prepared.isComplimentary
            ? issuedTickets.map((ticket) => ({ ...ticket, price: 0 }))
            : issuedTickets;
        const pdfBytes = await generateTicketPdf(
          prepared.orderInfo,
          renderedTickets,
          { previewWatermark: isSample },
        );
        return new Response(pdfBytes, {
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `inline; filename="VIRAMAYAK_2026_Preview_${prepared.orderInfo.reference_code}.pdf"`,
            "Cache-Control": "private, no-store",
            "CDN-Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "X-Ticket-Preview-Mode": isSample ? "sample" : "issued",
          },
        });
      } catch (error) {
        reportRequestError(error, env, ctx, request, "cockpit_ticket_preview");
        return adminJsonResponse({ error: "Could not prepare this ticket preview." }, 500);
      }
    }

    // GET /api/admin/orders/pending
    if (url.pathname === "/api/admin/orders/pending" && request.method === "GET") {
      if (!env.DB) {
        return adminJsonResponse(
          { error: "This service is temporarily unavailable. Please try again." },
          503,
        );
      }

      try {
        const statusFilter = url.searchParams.get("status") || "all";
        const allowedStatuses = new Set([
          "all",
          "pending",
          "approved",
          "rejected",
          "grace",
          "revoked",
        ]);
        if (!allowedStatuses.has(statusFilter)) {
          return jsonResponse({ error: "Invalid status filter." }, 400);
        }

        const search = (url.searchParams.get("search") || "").trim().slice(0, 100);
        const categoryFilter = url.searchParams.get("category") || "all";
        const categoryIds: Record<string, string> = {
          vip: "cat_vip",
          "vip lounge": "cat_vip",
          premium: "cat_prem",
          "premium circle": "cat_prem",
          general: "cat_gen",
          "comfort zone": "cat_gen",
          comfort: "cat_gen",
          standard: "cat_std",
          "main floor": "cat_std",
          floor: "cat_std",
        };
        if (categoryFilter !== "all" && !categoryIds[categoryFilter]) {
          return jsonResponse({ error: "Invalid category filter." }, 400);
        }

        const page = Number(url.searchParams.get("page") || 1);
        const pageSize = Number(url.searchParams.get("pageSize") || 20);
        if (
          !Number.isSafeInteger(page) ||
          page < 1 ||
          page > 10000 ||
          !Number.isSafeInteger(pageSize) ||
          pageSize < 1 ||
          pageSize > 50
        ) {
          return jsonResponse({ error: "Invalid queue pagination." }, 400);
        }

        const predicates: string[] = [COCKPIT_ORDER_SCOPE];
        const filterParams: string[] = [];
        if (statusFilter === "pending") predicates.push("o.status = 'UNDER_REVIEW'");
        else if (statusFilter === "approved") predicates.push("o.status = 'APPROVED'");
        else if (statusFilter === "rejected") {
          predicates.push(
            "o.status LIKE 'REJECT%' AND (o.rejection_grace_until IS NULL OR datetime(o.rejection_grace_until) <= datetime('now'))",
          );
        } else if (statusFilter === "grace") {
          predicates.push(
            "(o.status = 'REJECTED_GRACE' OR (COALESCE(o.verification_attempt, 1) > 1 AND o.previous_slip_r2_key IS NOT NULL AND o.status != 'APPROVED'))",
          );
        } else if (statusFilter === "revoked") {
          predicates.push("o.status = 'REVOKED'");
        }
        if (search) {
          const pattern = search.toLowerCase();
          predicates.push(
            "(instr(LOWER(o.reference_code), ?) > 0 OR instr(LOWER(o.attendee_name), ?) > 0 OR instr(LOWER(o.attendee_phone), ?) > 0 OR instr(LOWER(o.attendee_nic), ?) > 0)",
          );
          filterParams.push(pattern, pattern, pattern, pattern);
        }
        const categoryId = categoryIds[categoryFilter];
        if (categoryId) {
          predicates.push(
            "EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.category_id = ?)",
          );
          filterParams.push(categoryId);
        }
        const whereClause = predicates.length ? `WHERE ${predicates.join(" AND ")}` : "";
        const offset = (page - 1) * pageSize;

        const query = `
            SELECT
              o.id, o.clerk_user_id, o.attendee_email, o.category_id, c.name as category_name, c.price as unit_price,
              o.reference_code, o.quantity, o.amount_due, o.status,
              o.attendee_name, o.attendee_phone, o.attendee_nic, o.student_reg_no,
              o.slip_r2_key, o.slip_sha256, o.slip_ocr_text,
              o.previous_slip_r2_key, o.previous_slip_ocr_text,
              COALESCE(o.verification_attempt, 1) as verification_attempt,
              o.bank_tx_ref, o.rejection_reason, o.rejection_grace_until,
              o.reviewed_by, o.locked_by_verifier_id, o.locked_by_verifier_name,
              o.locked_at, o.lock_expires_at, o.items_json, o.seat_numbers_json,
              (SELECT GROUP_CONCAT(COALESCE(s.display_label, s.id), ', ') FROM seats s WHERE s.order_id = o.id) as assigned_seats,
              o.created_at, o.updated_at
            FROM orders o
            LEFT JOIN ticket_categories c ON o.category_id = c.id
            ${whereClause}
            ORDER BY o.updated_at DESC
            LIMIT ? OFFSET ?
          `;

        // Dashboard stats use the same submitted-receipt scope as the queue.
        const [ordersResult, totalResult, statsRow] = await Promise.all([
          env.DB.prepare(query)
            .bind(...filterParams, pageSize, offset)
            .all(),
          env.DB.prepare(`SELECT COUNT(*) as total FROM orders o ${whereClause}`)
            .bind(...filterParams)
            .first(),
          env.DB.prepare(
            `
            SELECT
              COALESCE(SUM(CASE WHEN status = 'UNDER_REVIEW' THEN 1 ELSE 0 END), 0) as pending,
              COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN 1 ELSE 0 END), 0) as approved,
              COALESCE(SUM(CASE WHEN status LIKE 'REJECT%' AND (rejection_grace_until IS NULL OR datetime(rejection_grace_until) <= datetime('now')) THEN 1 ELSE 0 END), 0) as rejected,
              COALESCE(SUM(CASE WHEN status = 'REJECTED_GRACE' AND datetime(rejection_grace_until) > datetime('now') THEN 1 ELSE 0 END), 0) as grace,
              COALESCE(SUM(CASE WHEN datetime(lock_expires_at) > datetime('now') THEN 1 ELSE 0 END), 0) as active_locks
            FROM orders o
            WHERE ${COCKPIT_ORDER_SCOPE}
          `,
          ).first(),
        ]);
        const results = ordersResult.results || [];

        const formatted = (results || []).map((order: any) => {
          let isLocked = false;
          if (order.lock_expires_at) {
            const cleanExpires =
              order.lock_expires_at.replace(" ", "T") +
              (order.lock_expires_at.includes("Z") ? "" : "Z");
            const expiresEpoch = new Date(cleanExpires).getTime();
            isLocked = !isNaN(expiresEpoch) && expiresEpoch > Date.now();
          }
          return {
            ...order,
            slip_url: order.slip_r2_key
              ? `/api/admin/orders/slip?key=${encodeURIComponent(order.slip_r2_key)}`
              : null,
            previous_slip_url: order.previous_slip_r2_key
              ? `/api/admin/orders/slip?key=${encodeURIComponent(order.previous_slip_r2_key)}`
              : null,
            is_locked: isLocked,
            reviewable: order.status === "UNDER_REVIEW",
          };
        });

        return jsonResponse({
          orders: formatted,
          count: formatted.length,
          total: Number(totalResult?.total) || 0,
          page,
          pageSize,
          stats: {
            pending: statsRow?.pending || 0,
            approved: statsRow?.approved || 0,
            rejected: statsRow?.rejected || 0,
            grace: statsRow?.grace || 0,
            active_locks: statsRow?.active_locks || 0,
          },
        });
      } catch (dbErr: any) {
        console.error("Failed to load orders:", dbErr);
      reportRequestError(dbErr, env, ctx, request, "review_queue_load");
        return jsonResponse({ error: "Could not load orders. Please try again." }, 500);
      }
    }

    // GET /api/admin/orders/activity (Live Shift & Audit Feed)
    if (url.pathname === "/api/admin/orders/activity" && request.method === "GET") {
      if (!env.DB) {
        return jsonResponse({ activities: [], total: 0 });
      }
      try {
        const sortOrder = url.searchParams.get("sort") === "asc" ? "ASC" : "DESC";
        const query = `
          SELECT l.id, l.event_type, l.order_id, l.payload, l.status, l.response_code, l.created_at,
                 o.reference_code, o.attendee_name, o.status AS order_status
          FROM dr_sync_logs l
          JOIN orders o ON o.id = l.order_id
          WHERE ${COCKPIT_ACTIVITY_SCOPE}
          ORDER BY l.id ${sortOrder}
          LIMIT 500
        `;
        const { results } = await env.DB.prepare(query).all();

        return jsonResponse({
          activities: results || [],
          total: results?.length || 0,
        });
      } catch {
        return jsonResponse({ activities: [], total: 0 });
      }
    }

    // POST /api/admin/orders/run-ocr (On-demand AI OCR extraction)
    if (url.pathname === "/api/admin/orders/run-ocr" && request.method === "POST") {
      if (!isFullyUnlocked) {
        return adminJsonResponse({ error: "Sign in to your staff workspace to continue." }, 403);
      }
      if (!env.DB || !env.BUCKET) {
        return adminJsonResponse(
          { error: "Receipt service is temporarily unavailable. Please try again." },
          500,
        );
      }
      if (!env.GEMINI_API_KEY) {
        return adminJsonResponse(
          { error: "Automatic receipt reading is unavailable. Please check the receipt yourself." },
          500,
        );
      }

      let body: any;
      try {
        body = await parseJsonLimited(request, 8 * 1024);
      } catch (error: any) {
        return adminJsonResponse(
          { error: error?.message || "Invalid request body." },
          error?.status || 400,
        );
      }
      const { orderId, type } = body || {};
      if (!orderId) return adminJsonResponse({ error: "Missing orderId" }, 400);
      if (type && type !== "slip")
        return adminJsonResponse({ error: "Please choose a payment receipt." }, 400);

      const order: any = await env.DB.prepare(
        "SELECT id, slip_r2_key, slip_ocr_text FROM orders WHERE id = ?",
      )
        .bind(orderId)
        .first()
        .catch(() => null);

      if (!order) return adminJsonResponse({ error: "Order not found" }, 404);

      let slipOcr: any = null;

      // Process payment receipt OCR only.
      if (order.slip_r2_key) {
        const slipObj = await env.BUCKET.get(order.slip_r2_key);
        if (slipObj) {
          const buf = await slipObj.arrayBuffer();
          const contentType = slipObj.httpMetadata?.contentType || "image/png";
          slipOcr = await runGeminiVisionOcr(
            env.GEMINI_API_KEY,
            "bank_slip",
            buf,
            contentType,
            env.HONEYBADGER_API_KEY,
            ctx,
            env.HONEYBADGER_ENVIRONMENT || "production",
          );
          const saved = await env.DB.prepare(
            "UPDATE orders SET version = version + 1, slip_ocr_text = ?, updated_at = datetime('now') WHERE id = ? AND slip_r2_key = ?",
          )
            .bind(JSON.stringify(slipOcr), orderId, order.slip_r2_key)
            .run();
          if (saved.meta.changes !== 1)
            return adminJsonResponse(
              {
                error: "This receipt changed while it was being read. Refresh and open it again.",
                code: "RECEIPT_CHANGED",
                refreshQueue: true,
              },
              409,
            );
        }
      }

      return adminJsonResponse({
        success: true,
        slipOcr,
      });
    }

    // POST /api/admin/orders/lock
    if (url.pathname === "/api/admin/orders/lock" && request.method === "POST") {
      if (!isFullyUnlocked) {
        return adminJsonResponse({ error: "Sign in to your staff workspace to continue." }, 403);
      }
      let body: any;
      try {
        body = await parseJsonLimited(request, 8 * 1024);
      } catch (error: any) {
        return adminJsonResponse(
          { error: error?.message || "Invalid request body." },
          error?.status || 400,
        );
      }
      const { orderId, verifierId, verifierName } = body || {};
      if (!orderId) return jsonResponse({ error: "Missing orderId" }, 400);

      const reviewerId = zeroTrustEmail || verifierId || "station_verifier";
      const reviewerName = zeroTrustEmail || verifierName || "Station Verifier";
      if (!env.DB)
        return jsonResponse({ error: "Review service unavailable. Please try again." }, 503);

      if (env.DB) {
        try {
          // Atomic conditional UPDATE: only succeeds if order is UNDER_REVIEW and either unlocked, locked by caller, or expired
          const lockRes = await env.DB.prepare(
            `
              UPDATE orders AS o
              SET version = version + 1, locked_by_verifier_id = ?,
                  locked_by_verifier_name = ?,
                  locked_at = datetime('now'),
                  lock_expires_at = datetime('now', '+15 minutes'),
                  updated_at = datetime('now')
              WHERE id = ?
                AND status = 'UNDER_REVIEW'
                AND ${COCKPIT_ORDER_SCOPE}
                AND (
                  locked_by_verifier_id IS NULL
                  OR locked_by_verifier_id = ?
                  OR datetime(lock_expires_at) <= datetime('now')
                )
            `,
          )
            .bind(reviewerId, reviewerName, orderId, reviewerId)
            .run();

          if (!lockRes.meta?.changes) {
            const current: any = await env.DB.prepare(
              `SELECT o.*, c.name as category_name, (${COCKPIT_ORDER_SCOPE}) AS cockpit_visible
                 FROM orders o
                 LEFT JOIN ticket_categories c ON o.category_id = c.id
                 WHERE o.id = ?`,
            )
              .bind(orderId)
              .first();

            if (!current) {
              return jsonResponse(
                {
                  error: "This order is no longer in the review queue.",
                  code: "ORDER_NOT_REVIEWABLE",
                  refreshQueue: true,
                },
                404,
              );
            }
            if (!current.cockpit_visible) {
              return jsonResponse(
                {
                  error: "This order is no longer in the review queue.",
                  code: "ORDER_NOT_REVIEWABLE",
                  refreshQueue: true,
                },
                409,
              );
            }
            if (
              current.status === "APPROVED" ||
              current.status.startsWith("REJECT") ||
              current.status === "REVOKED"
            ) {
              const formatted = {
                ...current,
                slip_url: current.slip_r2_key
                  ? `/api/admin/orders/slip?key=${encodeURIComponent(current.slip_r2_key)}`
                  : null,
                previous_slip_url: current.previous_slip_r2_key
                  ? `/api/admin/orders/slip?key=${encodeURIComponent(current.previous_slip_r2_key)}`
                  : null,
                is_locked: false,
                reviewable: false,
              };
              return jsonResponse({
                success: true,
                order: formatted,
                readOnly: true,
              });
            }
            if (current.status !== "UNDER_REVIEW") {
              return jsonResponse(
                {
                  error: "This order is no longer awaiting review.",
                  code: "ORDER_NOT_REVIEWABLE",
                  refreshQueue: true,
                },
                409,
              );
            }

            // Audit lock conflict in DR log
            syncTransactionToGoogleForm(env, ctx, {
              eventType: "LOCK_CONFLICT",
              orderId,
              referenceCode: current.reference_code || orderId,
              attendeeName: "Station Review",
              attendeePhone: "N/A",
              passDetails: "Lock attempt denied: order already locked",
              totalAmount: 0,
              verifier: reviewerName,
              decisionNotes: `Conflict: Order is already locked by ${current.locked_by_verifier_name || "another verifier"} until ${current.lock_expires_at}`,
            });

            return jsonResponse(
              {
                error: `Order is currently being reviewed by ${current.locked_by_verifier_name || "another verifier"}.`,
                locked: true,
                lockedBy: current.locked_by_verifier_name,
                lockExpiresAt: current.lock_expires_at,
              },
              423,
            );
          }
        } catch (lockErr: any) {
          console.error("Lock order error:", lockErr);
      reportRequestError(lockErr, env, ctx, request, "review_lock");
          return jsonResponse({ error: "Could not open this review. Please try again." }, 500);
        }
      }

      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      const openedOrder: any = await env.DB.prepare(
        `SELECT o.*, c.name AS category_name, (${COCKPIT_ORDER_SCOPE}) AS cockpit_visible FROM orders o
         LEFT JOIN ticket_categories c ON c.id = o.category_id WHERE o.id = ?`,
      )
        .bind(orderId)
        .first();
      if (!openedOrder?.cockpit_visible) {
        return jsonResponse(
          {
            error: "This order is no longer in the review queue.",
            code: "ORDER_NOT_REVIEWABLE",
            refreshQueue: true,
          },
          409,
        );
      }

      let orderRef = orderId;
      try {
        const ordRow: any = await env.DB.prepare("SELECT reference_code FROM orders WHERE id = ?")
          .bind(orderId)
          .first();
        if (ordRow?.reference_code) orderRef = ordRow.reference_code;
      } catch {}

      // Parallel Audit & Disaster Recovery Sync
      syncTransactionToGoogleForm(env, ctx, {
        eventType: "INSPECTION_LOCKED",
        orderId,
        referenceCode: orderRef,
        attendeeName: "Station Review",
        attendeePhone: "N/A",
        passDetails: "Order locked for inspection",
        totalAmount: 0,
        verifier: reviewerName,
        decisionNotes: `Lease acquired until ${expiresAt}`,
      });

      return jsonResponse({
        success: true,
        orderId,
        lockedBy: reviewerName,
        leaseDurationSeconds: 900,
        expiresAt,
        readOnly: openedOrder.status !== "UNDER_REVIEW",
        order: {
          ...openedOrder,
          reviewable: openedOrder.status === "UNDER_REVIEW",
          is_locked: openedOrder.status === "UNDER_REVIEW",
          slip_url: `/api/admin/orders/slip?key=${encodeURIComponent(openedOrder.slip_r2_key)}`,
        },
      });
    }

    // POST /api/admin/orders/release
    if (url.pathname === "/api/admin/orders/release" && request.method === "POST") {
      if (!isFullyUnlocked) {
        return adminJsonResponse({ error: "Sign in to your staff workspace to continue." }, 403);
      }
      let body: any;
      try {
        body = await parseJsonLimited(request, 16 * 1024);
      } catch (error: any) {
        return adminJsonResponse(
          { error: error?.message || "Invalid request body." },
          error?.status || 400,
        );
      }
      const { orderId, verifierId } = body || {};
      if (!orderId) return jsonResponse({ error: "Missing orderId" }, 400);

      const callerId = zeroTrustEmail || verifierId || "station_verifier";

      if (env.DB) {
        try {
          const releaseRes = await env.DB.prepare(
            `
              UPDATE orders
              SET version = version + 1, locked_by_verifier_id = NULL,
                  locked_by_verifier_name = NULL,
                  locked_at = NULL,
                  lock_expires_at = NULL,
                  updated_at = datetime('now')
              WHERE id = ?
                AND (
                  locked_by_verifier_id = ?
                  OR locked_by_verifier_id IS NULL
                  OR datetime(lock_expires_at) <= datetime('now')
                )
            `,
          )
            .bind(orderId, callerId)
            .run();

          if (!releaseRes.meta?.changes) {
            const existing: any = await env.DB.prepare(
              "SELECT locked_by_verifier_id, locked_by_verifier_name, lock_expires_at FROM orders WHERE id = ?",
            )
              .bind(orderId)
              .first();

            if (!existing) return jsonResponse({ error: "Order not found" }, 404);
            if (existing.locked_by_verifier_id && existing.locked_by_verifier_id !== callerId) {
              return jsonResponse(
                {
                  error: `This order is being reviewed by ${existing.locked_by_verifier_name || existing.locked_by_verifier_id}.`,
                },
                403,
              );
            }
          }
        } catch (releaseErr: any) {
          console.error("Release order error:", releaseErr);
      reportRequestError(releaseErr, env, ctx, request, "review_release");
          return jsonResponse({ error: "Could not finish this review. Please try again." }, 500);
        }
      }

      return jsonResponse({ success: true, orderId, released: true });
    }

    // GET /api/admin/orders/slip
    if (url.pathname === "/api/admin/orders/slip" && request.method === "GET") {
      const key = url.searchParams.get("key");
      if (!key || key.length > 512 || !/^slips\/[A-Za-z0-9._-]+$/.test(key)) {
        return jsonResponse({ error: "This receipt is unavailable. Refresh and try again." }, 400);
      }
      if (!env.BUCKET || !env.DB)
        return jsonResponse(
          { error: "Receipt service is temporarily unavailable. Please try again." },
          503,
        );

      const belongsToOrder = await env.DB.prepare(
        "SELECT 1 FROM orders WHERE slip_r2_key = ? OR previous_slip_r2_key = ? LIMIT 1",
      )
        .bind(key, key)
        .first();
      if (!belongsToOrder) return jsonResponse({ error: "Document not found" }, 404);

      const object = await env.BUCKET.get(key);
      if (!object) {
        return jsonResponse({ error: "This receipt could not be found." }, 404);
      }

      const headers = new Headers();
      object.writeHttpMetadata(headers);
      // Evidence is untrusted user content. Serve it as a download and prevent MIME sniffing.
      headers.set("Content-Type", "application/octet-stream");
      headers.set("Content-Disposition", 'attachment; filename="evidence"');
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("etag", object.httpEtag);
      headers.set("Cache-Control", "private, no-store");
      headers.set("CDN-Cache-Control", "no-store");
      for (const [k, v] of Object.entries(CORS_HEADERS)) {
        headers.set(k, v);
      }
      return new Response(object.body, { headers });
    }

    // POST /api/admin/orders/verify
    if (url.pathname === "/api/admin/orders/verify" && request.method === "POST") {
      if (!isFullyUnlocked) {
        return adminJsonResponse({ error: "Sign in to your staff workspace to continue." }, 403);
      }
      let body: any;
      try {
        body = await parseJsonLimited(request, 32 * 1024);
      } catch (error: any) {
        return adminJsonResponse(
          { error: error?.message || "Invalid request body." },
          error?.status || 400,
        );
      }
      const {
        orderId,
        action,
        rejectionReason,
        rejectionType = "INSTANT_RELEASE",
        verifierName,
        notes,
        bankTxRef,
      } = body || {};
      const safeBankTxRef = bankTxRef && String(bankTxRef).trim() ? String(bankTxRef).trim() : null;
      const safeNotes = notes && String(notes).trim() ? String(notes).trim() : null;

      if (
        typeof orderId !== "string" ||
        !orderId.trim() ||
        orderId.length > 128 ||
        !["APPROVE", "REJECT"].includes(action) ||
        (action === "REJECT" && !["GRACE_PERIOD", "INSTANT_RELEASE"].includes(rejectionType)) ||
        (safeBankTxRef && safeBankTxRef.length > 128) ||
        (safeNotes && safeNotes.length > 1000) ||
        (rejectionReason !== undefined && String(rejectionReason).length > 1000)
      ) {
        return jsonResponse(
          {
            error: "Invalid request: orderId and action ('APPROVE' | 'REJECT') are required.",
          },
          400,
        );
      }

      const reviewerId = zeroTrustEmail || verifierName || "station_verifier";

      if (!env.DB) {
        return jsonResponse(
          { error: "Review service is unavailable. Your decision has not been saved." },
          503,
        );
      }

      try {
        const order: any = await env.DB.prepare(
          `
            SELECT o.*, c.name as category_name, c.price as unit_price,
                   (${COCKPIT_ORDER_SCOPE}) AS cockpit_visible
            FROM orders o
            LEFT JOIN ticket_categories c ON o.category_id = c.id
            WHERE o.id = ?
          `,
        )
          .bind(orderId)
          .first();

        if (!order) {
          return jsonResponse({ error: "Order not found" }, 404);
        }
        if (
          !order.cockpit_visible ||
          (order.status !== "UNDER_REVIEW" &&
            !(action === "APPROVE" && order.status === "APPROVED"))
        ) {
          return jsonResponse(
            {
              error: "This order is no longer awaiting review.",
              code: "ORDER_NOT_REVIEWABLE",
              refreshQueue: true,
            },
            409,
          );
        }

        if (action === "APPROVE") {
          // Status guard
          if (order.status === "APPROVED") {
            const { results } = await env.DB.prepare(
              "SELECT id FROM issued_tickets WHERE order_id = ? ORDER BY rowid",
            )
              .bind(orderId)
              .all();
            if (!results || results.length !== Number(order.quantity)) {
              return jsonResponse(
                { error: "Approved order has incomplete passes. Contact event support." },
                409,
              );
            }
            return jsonResponse({
              success: true,
              action: "APPROVE",
              orderId,
              status: "APPROVED",
              replayed: true,
              issuedCount: results.length,
              ticketIds: results.map((ticket: any) => ticket.id),
            });
          }
          if (order.status === "REJECTED" || order.status === "PENDING_UPLOAD") {
            return jsonResponse(
              {
                error: `Order is in status ${order.status}. Cannot approve.`,
              },
              409,
            );
          }

          // 1. Determine tickets to create (respecting multi-category items_json)
          const ticketsToCreate: Array<{
            categoryId: string;
            attendeeName: string;
          }> = [];
          let invalidTicketBreakdown = false;
          if (order.items_json) {
            try {
              const parsedItems = JSON.parse(order.items_json);
              if (
                !Array.isArray(parsedItems) ||
                parsedItems.length === 0 ||
                parsedItems.length > 20
              ) {
                invalidTicketBreakdown = true;
              } else {
                for (const it of parsedItems) {
                  const itQty = Number(it?.quantity);
                  const validCatId =
                    typeof it?.categoryId === "string" && it.categoryId.trim()
                      ? it.categoryId.trim()
                      : order.category_id || "cat_std";
                  if (
                    !Number.isInteger(itQty) ||
                    itQty < 1 ||
                    itQty > 20 ||
                    ticketsToCreate.length + itQty > 20
                  ) {
                    invalidTicketBreakdown = true;
                    break;
                  }
                  for (let q = 0; q < itQty; q++) {
                    ticketsToCreate.push({
                      categoryId: validCatId,
                      attendeeName: it.attendeeName || order.attendee_name,
                    });
                  }
                }
              }
            } catch {
              invalidTicketBreakdown = true;
            }
          }
          if (invalidTicketBreakdown) {
            console.error("[Admin Approval] Stored ticket quantity breakdown is invalid.", {
              orderId,
            });
            return jsonResponse(
              { error: "Order ticket quantities are invalid. No tickets were issued." },
              409,
            );
          }
          if (ticketsToCreate.length === 0) {
            const qty = Number(order.quantity);
            if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
              return jsonResponse(
                { error: "Order ticket quantity is invalid. No tickets were issued." },
                409,
              );
            }
            for (let q = 0; q < qty; q++) {
              ticketsToCreate.push({
                categoryId: order.category_id || "cat_std",
                attendeeName: order.attendee_name,
              });
            }
          }
          if (ticketsToCreate.length !== Number(order.quantity)) {
            return jsonResponse(
              { error: "Order ticket quantities do not match. No tickets were issued." },
              409,
            );
          }

          // Prepare atomic update statement
          const updateOrderStmt = env.DB.prepare(
            `
              UPDATE orders
              SET version = version + 1, status = 'APPROVED', reviewed_by = ?, verified_at = datetime('now'),
                  bank_tx_ref = COALESCE(?, bank_tx_ref),
                  rejection_reason = NULL, rejection_grace_until = NULL,
                  locked_by_verifier_id = NULL, locked_by_verifier_name = NULL, locked_at = NULL, lock_expires_at = NULL,
                  updated_at = datetime('now')
              WHERE id = ?
                AND status IN ('UNDER_REVIEW', 'REJECTED_GRACE')
                AND (
                  locked_by_verifier_id = ?
                  OR locked_by_verifier_id IS NULL
                  OR datetime(lock_expires_at) <= datetime('now')
                )
            `,
          ).bind(reviewerId, safeBankTxRef, orderId, reviewerId);

          // Prepare ticket inserts
          const ticketInsertStmts: D1PreparedStatement[] = [];
          const issuedTickets: any[] = [];

          // Load category details to accurately resolve names and prices for multi-category orders
          const { results: allCats } = await env.DB.prepare(
            "SELECT id, name, price FROM ticket_categories",
          ).all();
          const catLookup = new Map(
            ((allCats || []) as any[]).map((c: any) => [
              c.id,
              { name: String(c.name), price: Number(c.price) },
            ]),
          );
          if (ticketsToCreate.some((item) => !catLookup.has(item.categoryId))) {
            return jsonResponse(
              { error: "A booked pass category is unavailable. No tickets were issued." },
              409,
            );
          }

          // Validate persisted category quantities. Missing legacy seat metadata
          // must never block an otherwise valid category/count order.
          const { results: categoryItems } = await env.DB.prepare(
            "SELECT category_id, quantity FROM order_items WHERE order_id = ?",
          ).bind(orderId).all();
          try {
            assertBookedCategoryCounts(
              ticketsToCreate.map((item) => item.categoryId),
              categoryItems || [],
            );
          } catch {
            return jsonResponse({ error: "Booked category quantities do not match. No tickets were issued." }, 409);
          }

          // Guard against unconfigured HMAC secret
          if (!secretKey) {
            console.error("[Admin Approval] Cannot issue tickets: TICKET_HMAC_SECRET is missing.");
            return jsonResponse(
              { error: "Tickets could not be issued. Contact event support." },
              500,
            );
          }

          const { results: bookedPrices } = await env.DB.prepare(
            "SELECT category_id, MIN(unit_price) AS unit_price FROM order_items WHERE order_id = ? GROUP BY category_id",
          )
            .bind(orderId)
            .all();
          const priceByCategory = new Map(
            (bookedPrices || []).map((item: any) => [item.category_id, Number(item.unit_price)]),
          );
          for (const item of ticketsToCreate) {
            const ticketId = generateCsprngId("tkt", 8);
            const ticketToken = generateCsprngId("v1_tk", 12);
            const ticketAttendeeName = (item.attendeeName || order.attendee_name || "").trim();
            const catInfo = catLookup.get(item.categoryId);
            const catName = catInfo?.name || order.category_name || "Official Admission Pass";
            const catPrice =
              priceByCategory.get(item.categoryId) ??
              catInfo?.price ??
              (order.amount_due ? Math.round(order.amount_due / ticketsToCreate.length) : 0);
            const seatNo = null;

            const ticketHmac = await generateTicketHmac(
              {
                ticketId,
                orderId: order.id,
                categoryId: item.categoryId,
                attendeeName: ticketAttendeeName,
              },
              secretKey,
            );
            const secondaryKey = generateSecondarySecurityKey();

            ticketInsertStmts.push(
              env.DB.prepare(
                `
              INSERT INTO issued_tickets (
                id, order_id, clerk_user_id, category_id, attendee_name,
                ticket_token, hmac_signature, secondary_security_key, is_used, seat_number, unit_price, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, datetime('now'))
            `,
              ).bind(
                ticketId,
                order.id,
                order.clerk_user_id || "guest",
                item.categoryId,
                ticketAttendeeName,
                ticketToken,
                ticketHmac,
                secondaryKey,
                seatNo,
                catPrice,
              ),
            );

            issuedTickets.push({
              id: ticketId,
              ticket_token: ticketToken,
              attendee_name: ticketAttendeeName,
              category_id: item.categoryId,
              category_name: catName,
              seat_number: seatNo,
              price: catPrice,
              hmac_signature: ticketHmac,
            });
          }

          const userEmail =
            order.attendee_email ||
            (order.clerk_user_id?.includes("@") ? order.clerk_user_id : null);
          const approvalTask: BundledTaskMessage = {
            eventId: generateCsprngId("evt", 8),
            eventType: "ORDER_APPROVED",
            orderId,
            payload: {
              drSyncPayload: {
                eventType: "ORDER_APPROVED",
                orderId,
                referenceCode: order.reference_code,
                attendeeName: order.attendee_name,
                attendeePhone: order.attendee_phone || "",
                attendeeEmail: userEmail || order.clerk_user_id || "",
                passDetails: `${order.category_name || "Admission Pass"} x${issuedTickets.length}`,
                totalAmount: order.amount_due || 0,
                slipKey: order.slip_r2_key || "N/A",
                verifier: reviewerId,
                decisionNotes: safeNotes
                  ? `Approved by ${reviewerId}. ${issuedTickets.length} passes issued. Notes: ${safeNotes}`
                  : `Approved by ${reviewerId}. ${issuedTickets.length} passes issued.`,
                ticketTokens: issuedTickets.map((t) => t.ticket_token).join(", "),
                seats: issuedTickets.map((t) => t.seat_number).filter(Boolean) as string[],
              },
              ...(userEmail
                ? {
                    emailData: {
                      recipient: userEmail,
                      template: "CONFIRMATION" as const,
                      subject: `Official Admission Passes: VIRAMAYAK 2026 (Ref: ${order.reference_code})`,
                      orderInfo: {
                        reference_code: order.reference_code,
                        attendee_name: order.attendee_name,
                        category_name: order.category_name,
                        quantity: order.quantity,
                        amount_due: order.amount_due,
                        created_at: order.created_at,
                      },
                    },
                  }
                : {}),
            },
            actions: userEmail ? ["SYNC_DR", "DISPATCH_EMAIL"] : ["SYNC_DR"],
            timestamp: Date.now(),
          };

          // Assert the CAS inside the transaction, before any dependent write.
          // One INSERT per pass also stays below D1's 100 bound-parameter limit.
          try {
            await env.DB.batch([
              updateOrderStmt,
              assertPreviousWrite(env.DB, 1, reviewerId, "ORDER_APPROVED", orderId),
              ...ticketInsertStmts,
              prepareOutboxTask(env.DB, approvalTask),
            ]);
          } catch (error) {
            if (!isAtomicWriteConflict(error)) throw error;
            const recheckOrder: any = await env.DB.prepare(
              "SELECT status, locked_by_verifier_name FROM orders WHERE id = ?",
            )
              .bind(orderId)
              .first();
            let conflictMsg =
              "This review has ended or the order has changed. Refresh and open the order again.";
            if (recheckOrder?.status === "EXPIRED") {
              conflictMsg = "Order expired during review. The reserved seats have been released.";
            } else if (recheckOrder?.status === "APPROVED") {
              const { results } = await env.DB.prepare(
                "SELECT id FROM issued_tickets WHERE order_id = ? ORDER BY rowid",
              )
                .bind(orderId)
                .all();
              if (results?.length === Number(order.quantity)) {
                return jsonResponse({
                  success: true,
                  action: "APPROVE",
                  orderId,
                  status: "APPROVED",
                  replayed: true,
                  ticketsIssued: results.length,
                  ticketIds: results.map((ticket: any) => ticket.id),
                });
              }
              conflictMsg = "Approved order has incomplete passes. Contact event support.";
            } else if (recheckOrder?.locked_by_verifier_name) {
              conflictMsg = `This order is being reviewed by ${recheckOrder.locked_by_verifier_name}.`;
            }
            return jsonResponse({ error: conflictMsg }, 409);
          }

          // Phase 5 Blueprint: Synchronize Approval with EventInventoryDO
          if (env.EVENT_INVENTORY) {
            try {
              const doId = env.EVENT_INVENTORY.idFromName("viramayak-2026");
              const stub = env.EVENT_INVENTORY.get(doId);
              ctx.waitUntil(
                stub.fetch(
                  new Request("https://event-inventory/approve", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ orderId }),
                  }),
                ),
              );
            } catch (doErr) {
              console.error("[APPROVE_DO_SYNC_ERROR]", doErr);
            }
          }

          ctx.waitUntil(
            dispatchBundledTask(env, ctx, approvalTask).catch((error) =>
              console.error("[APPROVAL_OUTBOX_PUBLISH_PENDING]", error),
            ),
          );

          const categoryCounts = Array.from(
            issuedTickets.reduce((counts, ticket) => {
              const name = String(ticket.category_name || "Admission Pass");
              counts.set(name, (counts.get(name) || 0) + 1);
              return counts;
            }, new Map<string, number>()),
            ([name, quantity]) => ({ name, quantity }),
          );
          ctx.waitUntil(
            notifyOrderApproved(env, {
              orderId,
              referenceCode: String(order.reference_code || ""),
              attendeeName: String(order.attendee_name || ""),
              quantity: issuedTickets.length,
              amountDue: Number(order.amount_due || 0),
              verifierName: String(verifierName || order.locked_by_verifier_name || zeroTrustEmail || reviewerId),
              categoryCounts,
              messageId: (order.telegram_message_id === null || order.telegram_message_id === undefined) ? null : Number(order.telegram_message_id),
              chatId: (order.telegram_chat_id === null || order.telegram_chat_id === undefined) ? null : String(order.telegram_chat_id),
            }, ctx).catch(() => console.warn({ event: "telegram_order_approval_notification", orderId, status: "FAILED", reason: "UNEXPECTED_ERROR" })),
          );

          console.info(JSON.stringify({ event: "order_approved", service: "viramayak-ops", order_id: orderId, tickets: issuedTickets.length }));
          return jsonResponse({
            success: true,
            action: "APPROVE",
            orderId,
            referenceCode: order.reference_code,
            ticketsIssued: issuedTickets.length,
            reviewer: reviewerId,
          });
        } else {
          // REJECT
          if (order.status === "APPROVED") {
            return jsonResponse(
              {
                error: "Order already approved. Cannot reject an approved order.",
              },
              409,
            );
          }
          if (order.status === "REJECTED" && !order.rejection_grace_until) {
            return jsonResponse({ error: "Order already permanently rejected." }, 409);
          }

          const isGrace = rejectionType === "GRACE_PERIOD";
          const graceUntil = isGrace
            ? new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
            : null;
          const newStatus = isGrace ? "REJECTED_GRACE" : "REJECTED";

          const updateOrderStmt = env.DB.prepare(
            `
              UPDATE orders
              SET version = version + 1, status = ?, rejection_reason = ?, rejection_grace_until = ?, reviewed_by = ?, verified_at = datetime('now'),
                  bank_tx_ref = COALESCE(?, bank_tx_ref),
                  locked_by_verifier_id = NULL, locked_by_verifier_name = NULL, locked_at = NULL, lock_expires_at = NULL,
                  updated_at = datetime('now')
              WHERE id = ?
                AND status IN ('UNDER_REVIEW', 'REJECTED_GRACE')
                AND (
                  locked_by_verifier_id = ?
                  OR locked_by_verifier_id IS NULL
                  OR datetime(lock_expires_at) <= datetime('now')
                )
            `,
          ).bind(
            newStatus,
            rejectionReason || "Payment slip verification failed",
            graceUntil,
            reviewerId,
            safeBankTxRef,
            orderId,
            reviewerId,
          );

          const rejectUserEmail =
            order.attendee_email ||
            (order.clerk_user_id?.includes("@") ? order.clerk_user_id : null);
          const rejectionTask: BundledTaskMessage = {
            eventId: generateCsprngId("evt", 8),
            eventType: "ORDER_REJECTED",
            orderId,
            payload: {
              drSyncPayload: {
                eventType: "ORDER_REJECTED",
                orderId,
                referenceCode: order.reference_code,
                attendeeName: order.attendee_name,
                attendeePhone: order.attendee_phone || "",
                attendeeEmail:
                  order.attendee_email ||
                  (order.clerk_user_id?.includes("@") ? order.clerk_user_id : ""),
                passDetails: `${order.category_name || "Admission Pass"} x${order.quantity || 1}`,
                totalAmount: order.amount_due || 0,
                slipKey: order.slip_r2_key || "N/A",
                verifier: reviewerId,
                decisionNotes: safeNotes
                  ? `Rejected (${rejectionType}): ${rejectionReason || "Payment slip verification failed"}. Notes: ${safeNotes}`
                  : `Rejected (${rejectionType}): ${rejectionReason || "Payment slip verification failed"}`,
              },
              ...(rejectUserEmail
                ? {
                    emailData: {
                      recipient: rejectUserEmail,
                      template: isGrace
                        ? ("REJECTION_GRACE" as const)
                        : ("REJECTION_INSTANT" as const),
                      subject: `Order Verification Update: VIRAMAYAK 2026 (Ref: ${order.reference_code})`,
                      orderInfo: {
                        reference_code: order.reference_code,
                        attendee_name: order.attendee_name,
                        category_name: order.category_name,
                        quantity: order.quantity,
                        amount_due: order.amount_due,
                      },
                      rejectionOptions: {
                        reference_code: order.reference_code,
                        attendee_name: order.attendee_name,
                        category_name: order.category_name,
                        amount_due: order.amount_due,
                        rejection_type: rejectionType,
                        rejection_reason: rejectionReason || "Payment slip verification failed",
                        rejection_grace_until: graceUntil,
                      },
                    },
                  }
                : {}),
            },
            actions: rejectUserEmail ? ["SYNC_DR", "DISPATCH_EMAIL"] : ["SYNC_DR"],
            timestamp: Date.now(),
          };
          const batchStmts = [
            updateOrderStmt,
            assertPreviousWrite(env.DB, 1, reviewerId, "ORDER_REJECTED", orderId),
          ];

          // If permanent rejection (INSTANT_RELEASE), replenish reserved seats back to inventory atomically
          if (rejectionType === "INSTANT_RELEASE") {
            // Release specific auditorium seats
            batchStmts.push(
              env.DB.prepare(
                "UPDATE seats SET status = 'AVAILABLE', order_id = NULL, held_by_token = NULL, held_until = NULL WHERE order_id = ?",
              ).bind(orderId),
            );

            try {
              if (order.items_json) {
                const items = JSON.parse(order.items_json);
                if (
                  !Array.isArray(items) ||
                  !items.length ||
                  items.reduce((sum: number, item: any) => sum + Number(item.quantity), 0) !==
                    Number(order.quantity)
                ) {
                  throw new Error("Invalid stored inventory quantities");
                }
                if (Array.isArray(items)) {
                  for (const it of items) {
                    const itQty = Number(it.quantity);
                    if (
                      !Number.isInteger(itQty) ||
                      itQty < 1 ||
                      itQty > 20 ||
                      typeof it.categoryId !== "string" ||
                      !it.categoryId.trim()
                    ) {
                      throw new Error("Invalid stored inventory item");
                    }
                    batchStmts.push(
                      env.DB.prepare(
                        "UPDATE ticket_categories SET available_seats = available_seats + ? WHERE id = ?",
                      ).bind(itQty, it.categoryId),
                    );
                  }
                }
              } else if (order.category_id) {
                const ordQty = Math.max(1, order.quantity || 1);
                batchStmts.push(
                  env.DB.prepare(
                    "UPDATE ticket_categories SET available_seats = available_seats + ? WHERE id = ?",
                  ).bind(ordQty, order.category_id),
                );
              }
            } catch (restockErr) {
              console.error("Failed to parse items for atomic restock:", restockErr);
              return jsonResponse(
                { error: "This order needs support. No decision has been saved." },
                409,
              );
            }
          }

          try {
            batchStmts.push(prepareOutboxTask(env.DB, rejectionTask));
            await env.DB.batch(batchStmts);
          } catch (error) {
            if (!isAtomicWriteConflict(error)) throw error;
            return jsonResponse(
              {
                error:
                  "This review has ended or the order has changed. Refresh and open the order again.",
              },
              409,
            );
          }

          // Keep seats linked to the rejected order during its retry grace period.
          // The sweeper synchronizes the release after rejection_grace_until expires.
          if (rejectionType === "INSTANT_RELEASE" && env.EVENT_INVENTORY) {
            try {
              const doId = env.EVENT_INVENTORY.idFromName("viramayak-2026");
              const stub = env.EVENT_INVENTORY.get(doId);
              ctx.waitUntil(
                stub.fetch(
                  new Request("https://event-inventory/reject", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ orderId }),
                  }),
                ),
              );
            } catch (doErr) {
              console.error("[REJECT_DO_SYNC_ERROR]", doErr);
            }
          }

          ctx.waitUntil(
            dispatchBundledTask(env, ctx, rejectionTask).catch((error) =>
              console.error("[REJECTION_OUTBOX_PUBLISH_PENDING]", error),
            ),
          );

          console.info(JSON.stringify({ event: "order_rejected", service: "viramayak-ops", order_id: orderId, status: newStatus }));
          ctx.waitUntil((async () => {
            const { results = [] } = await env.DB.prepare(
              "SELECT c.name, SUM(i.quantity) AS quantity FROM order_items i JOIN ticket_categories c ON c.id=i.category_id WHERE i.order_id=? GROUP BY c.id,c.name ORDER BY c.name",
            ).bind(orderId).all();
            await notifyOrderRejected(env, {
              orderId, referenceCode: String(order.reference_code || ""),
              attendeeName: String(order.attendee_name || ""), quantity: Number(order.quantity), amountDue: Number(order.amount_due || 0),
              verifierName: String(verifierName || order.locked_by_verifier_name || zeroTrustEmail || reviewerId),
              categoryCounts: results.map((row: any) => ({ name: String(row.name), quantity: Number(row.quantity) })),
              decision: isGrace ? "REJECTED_GRACE" : "REJECTED", rejectionReason: String(rejectionReason || "Payment slip verification failed"),
              messageId: order.telegram_message_id == null ? null : Number(order.telegram_message_id),
              chatId: order.telegram_chat_id == null ? null : String(order.telegram_chat_id),
            }, ctx);
          })().catch(() => console.warn({ event: "telegram_order_rejection_notification", orderId, status: "FAILED" })));
          return jsonResponse({
            success: true,
            action: "REJECT",
            orderId,
            status: newStatus,
            rejectionType,
            rejectionReason,
            graceUntil,
          });
        }
      } catch (verifyErr: any) {
        console.error("Verify order error:", verifyErr);
      reportRequestError(verifyErr, env, ctx, request, "review_decision");
        return jsonResponse(
          {
            error: `We couldn't save your decision. Please try again.`,
          },
          500,
        );
      }
    }
  }

  return null;
}
