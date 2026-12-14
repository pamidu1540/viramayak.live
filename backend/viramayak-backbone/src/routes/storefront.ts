// SPDX-License-Identifier: MPL-2.0
import { ticketPrice } from "../lib/ticket-offer";
import { reportRequestError } from "../lib/honeybadger";
import { validateCheckoutDraft, saveCheckoutDraft, purgeExpiredCheckoutDrafts } from "../lib/checkout-drafts";
/**
 * VIRAMAYAK 2026 - Storefront Booking & Public Ticket Pass Routes
 * Commits category capacity, order items and outbox work together in D1.
 * New reservations contain category quantities only. R2 retains payment evidence.
 * Status, ownership and approved PDF reads use the D1 order/ticket ledger.
 */

import { generateTicketPdf, MAX_TICKET_PDF_COUNT } from "../engines/ticket-pass-engine";
import { cachedPublicResponse, PUBLIC_CACHE_POLICY } from "../lib/public-cache";
import { assertPreviousWrite, isAtomicWriteConflict } from "../lib/atomic-write";
import { deriveBookingValue, bookingRequestHash } from "../lib/booking-intent";
import { prepareOutboxTask } from "../lib/task-outbox";
import { verifyBookingChallenge } from "../lib/turnstile";
import { prepareOrderItems } from "../lib/order-items";
import { dispatchBundledTask, type BundledTaskMessage } from "../lib/queue-producer";
import { verifyClerkJwt, generateMeaningfulRefCode, generateCsprngId } from "../lib/crypto";
import { createInventoryDoRequest } from "../lib/inventory-do-auth";
import {
  detectRasterImageType,
  parseJsonLimited,
  parseFormDataLimited,
  validateOrderCreatePayload,
  validateSlipUploadFormData,
} from "../lib/validation";

export interface StorefrontRouteContext {
  request: Request;
  env: any;
  ctx: ExecutionContext;
  url: URL;
  CORS_HEADERS: Record<string, string>;
  jsonResponse: (data: unknown, status?: number, extraHeaders?: Record<string, string>) => Response;
}

export async function handleStorefrontRoutes(
  context: StorefrontRouteContext,
): Promise<Response | null> {
  const { request, env, ctx, url, CORS_HEADERS, jsonResponse } = context;

  // Private trace only: this endpoint never creates an order or allocates capacity.
  if (url.pathname === "/api/order/checkout-draft" && request.method === "POST") {
    const authorization = request.headers.get("Authorization") || "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
    if (!token) return jsonResponse({ error: "Sign in is required." }, 401);
    const identity = await verifyClerkJwt(token, env);
    if (!identity.valid || !identity.userId)
      return jsonResponse({ error: "Sign in is required." }, 401);
    if (!env.DB) return jsonResponse({ error: "Checkout saving unavailable." }, 503);
    const draft = validateCheckoutDraft(await parseJsonLimited(request, 8192));
    const saved = await saveCheckoutDraft(env.DB, identity.userId, identity.email?.toLowerCase() || null, draft);
    let held = false;
    if (saved && env.EVENT_INVENTORY && env.TICKET_HMAC_SECRET) {
      try {
        const stub = env.EVENT_INVENTORY.get(env.EVENT_INVENTORY.idFromName("viramayak-2026"));
        const signed = await createInventoryDoRequest("/category-hold/acquire", {
          ownerId: identity.userId, referenceCode: draft.referenceCode, items: draft.items, durationMinutes: 15,
        }, env.TICKET_HMAC_SECRET);
        const response = await stub.fetch(signed);
        const holdResult = response.ok ? await response.json().catch(() => ({})) as { alreadyCommitted?: boolean } : null;
        held = response.ok && holdResult?.alreadyCommitted !== true;
        if (!response.ok) console.info("[CHECKOUT_CATEGORY_HOLD_UNAVAILABLE]", { status: response.status });
      } catch { console.info("[CHECKOUT_CATEGORY_HOLD_UNAVAILABLE]"); }
    }
    ctx.waitUntil(purgeExpiredCheckoutDrafts(env.DB).catch(() =>
      console.warn("[CHECKOUT_DRAFT_RETENTION_PENDING]")));
    return jsonResponse({ success: true, saved, held }, 202);
  }

  // PUBLIC STOREFRONT APIS (viramayak.live/api/*)
  // GET /api/tickets/pdf?ref=VMKXXXX  [Phase 2: Requires Clerk JWT — owner only]
  if (url.pathname === "/api/tickets/pdf" && request.method === "GET") {
    if (!env.DB) {
      return jsonResponse(
        { error: "This service is temporarily unavailable. Please try again." },
        500,
      );
    }

    // Verify Clerk JWT from Authorization header
    const authHeader = request.headers.get("Authorization") || "";
    const clerkToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!clerkToken) {
      return jsonResponse(
        {
          error: "Please sign in to download your tickets.",
        },
        401,
      );
    }

    // Resolve Clerk identity strictly from token using cryptographic JWT verification
    const decoded = await verifyClerkJwt(clerkToken, env);
    const clerkUserId = decoded.userId || null;
    const clerkEmail = decoded.email ? decoded.email.toLowerCase() : null;

    if (!clerkUserId) {
      return jsonResponse({ error: "Please sign in again to continue." }, 401);
    }

    const ref = url.searchParams.get("ref")?.trim();
    if (!ref) {
      return jsonResponse({ error: "Enter your booking reference code." }, 400);
    }

    const order: any = await env.DB.prepare(
      `
        SELECT o.*, c.name as category_name
        FROM orders o
        LEFT JOIN ticket_categories c ON o.category_id = c.id
        WHERE UPPER(o.reference_code) = UPPER(?)
      `,
    )
      .bind(ref)
      .first();

    // Phase 2: Return nothing if order not found OR if not owned by the requesting user
    if (!order) {
      return jsonResponse({ error: "Order not found" }, 404);
    }

    const ownsOrder =
      (order.clerk_user_id && order.clerk_user_id === clerkUserId) ||
      (order.clerk_user_id?.startsWith("guest_") &&
        clerkEmail &&
        order.attendee_email &&
        order.attendee_email.toLowerCase() === clerkEmail);

    if (!ownsOrder) {
      // Return same 404 — never reveal that the order exists to unauthorized users
      return jsonResponse({ error: "Order not found" }, 404);
    }

    if (order.status !== "APPROVED") {
      return jsonResponse(
        {
          error: "Tickets have not yet been approved or verified for this order.",
        },
        403,
      );
    }

    const { results: ticketRows } = await env.DB.prepare(
      `
        SELECT t.id, t.attendee_name, t.category_id, t.ticket_token, t.hmac_signature,
               t.seat_number, t.is_used, t.created_at,
               c.name as category_name, COALESCE(t.unit_price, c.price) as price
        FROM issued_tickets t
        LEFT JOIN ticket_categories c ON t.category_id = c.id
        WHERE t.order_id = ?
        ORDER BY t.rowid ASC
      `,
    )
      .bind(order.id)
      .all();

    const tickets = (ticketRows || []) as any[];
    if (tickets.length === 0 || tickets.length !== Number(order.quantity)) {
      return jsonResponse(
        { error: "Issued passes are incomplete. Please contact event support." },
        409,
      );
    }
    if (tickets.length > MAX_TICKET_PDF_COUNT) {
      return jsonResponse(
        {
          error: `This booking exceeds the ${MAX_TICKET_PDF_COUNT}-pass PDF limit. Contact event support for assistance.`,
        },
        413,
      );
    }

    try {
      const pdfBytes = await generateTicketPdf(
        {
          reference_code: order.reference_code,
          attendee_name: order.attendee_name,
          category_name: order.category_name,
          quantity: order.quantity,
          amount_due: order.amount_due,
        },
        tickets,
      );

      return new Response(pdfBytes, {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="VIRAMAYAK_2026_Tickets_${order.reference_code}.pdf"`,
          "Cache-Control": "private, no-store",
          "CDN-Cache-Control": "no-store",
          ...CORS_HEADERS,
        },
      });
    } catch (pdfErr: any) {
      console.error("PDF generation failed:", pdfErr);
      reportRequestError(pdfErr, env, ctx, request, "ticket_pdf");
      return jsonResponse({ error: "Failed to generate PDF passes" }, 500);
    }
  }

  // GET /api/tickets/categories or /api/categories
  if (
    (url.pathname === "/api/tickets/categories" || url.pathname === "/api/categories") &&
    request.method === "GET"
  ) {
    if (!env.DB) {
      return jsonResponse({ categories: [] });
    }
    if (env.EVENT_INVENTORY && env.TICKET_HMAC_SECRET) {
      try {
        const auth = request.headers.get("Authorization") || "";
        const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
        const identity = token ? await verifyClerkJwt(token, env) : null;
        const referenceCode = url.searchParams.get("ref")?.trim().toUpperCase();
        const stub = env.EVENT_INVENTORY.get(env.EVENT_INVENTORY.idFromName("viramayak-2026"));
        const signed = await createInventoryDoRequest("/category-availability", {
          ...(identity?.valid && identity.userId ? { ownerId: identity.userId } : {}),
          ...(identity?.valid && identity.userId && referenceCode && /^VMK[2-9A-HJ-NP-Z]{5}$/.test(referenceCode) ? { referenceCode } : {}),
        }, env.TICKET_HMAC_SECRET);
        const response = await stub.fetch(signed);
        if (response.ok) {
          const data = await response.json() as { categories: Array<{ id: string }> };
          return jsonResponse({ categories: data.categories.filter(category => category.id !== "cat_pos_200") }, 200, {
            "Cache-Control": identity?.valid ? "private, no-store" : "public, max-age=5, s-maxage=5",
            "CDN-Cache-Control": identity?.valid ? "no-store" : "public, max-age=5",
          });
        }
      } catch { /* Fall through to the D1 snapshot if the coordinator is unavailable. */ }
    }
    return cachedPublicResponse(context, PUBLIC_CACHE_POLICY.categories, async () => {
      const { results } = await env.DB.prepare(
        "SELECT * FROM ticket_categories WHERE is_active = 1 AND id <> 'cat_pos_200' ORDER BY price ASC",
      ).all();
      return jsonResponse({ categories: results || [] });
    });
  }

  // POST /api/order/create or /api/orders/create
  if (
    (url.pathname === "/api/order/create" || url.pathname === "/api/orders/create") &&
    request.method === "POST"
  ) {
    let rawBody: unknown;
    try {
      rawBody = await parseJsonLimited(request, 32 * 1024);
    } catch (error: any) {
      return jsonResponse(
        {
          error:
            error?.message || "We couldn't process your request. Please refresh and try again.",
        },
        error?.status || 400,
      );
    }
    if (!rawBody) {
      return jsonResponse(
        { error: "We couldn't process your request. Please refresh and try again." },
        400,
      );
    }

    if (!env.DB) {
      return jsonResponse(
        { error: "This service is temporarily unavailable. Please try again." },
        500,
      );
    }

    const createAuthHeader = request.headers.get("Authorization") || "";
    const createClerkToken = createAuthHeader.startsWith("Bearer ")
      ? createAuthHeader.slice(7).trim()
      : "";
    if (!createClerkToken) {
      return jsonResponse({ error: "Sign in is required to book tickets." }, 401);
    }
    let authenticatedUserId: string | null = null;
    let authenticatedEmail: string | null = null;
    const decoded = await verifyClerkJwt(createClerkToken, env);
    if (!decoded.valid || !decoded.userId) {
      return jsonResponse({ error: "Please sign in again to continue." }, 401);
    }
    authenticatedUserId = decoded.userId;
    authenticatedEmail = decoded.email?.toLowerCase() || null;

    const validatedInput = validateOrderCreatePayload(rawBody, authenticatedUserId);

    const challenge = await verifyBookingChallenge(
      request,
      (rawBody as Record<string, unknown>)["cf-turnstile-response"],
      env,
    );
    if (challenge !== "verified") {
      return jsonResponse(
        {
          code: challenge === "unconfigured" ? "VERIFICATION_UNAVAILABLE" : "VERIFICATION_FAILED",
          error:
            challenge === "unconfigured"
              ? "Booking verification is temporarily unavailable. Please try again later."
              : "Please complete the security check again and retry your booking.",
        },
        challenge === "unconfigured" ? 503 : 403,
      );
    }

    const {
      items,
      attendeeName,
      attendeePhone,
      attendeeEmail: cleanAttendeeEmail,
      attendeeNic: cleanAttendeeNic,
      clerkUserId: cleanClerkUserId,
      referenceCode,
      studentRegNo,
    } = validatedInput;
    const requestKey = (rawBody as Record<string, unknown>).idempotencyKey;
    if (
      requestKey !== undefined &&
      (typeof requestKey !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(requestKey))
    ) {
      return jsonResponse({ error: "We couldn't start your booking. Refresh and try again." }, 400);
    }
    const orderId = requestKey
      ? `ord_${(await deriveBookingValue("order", cleanClerkUserId, requestKey as string, env.TICKET_HMAC_SECRET)).slice(0, 32)}`
      : generateCsprngId("ord", 8);
    const requestHash = await bookingRequestHash({
      items: items.map((item) => [item.categoryId, item.quantity]).sort(),
      seatIds: [], // Preserve hashes of existing category-only idempotency keys.
      attendeeName,
      attendeePhone,
      email: cleanAttendeeEmail || authenticatedEmail,
      nic: cleanAttendeeNic,
      studentRegNo: studentRegNo || null,
    });
    const uploadToken = requestKey
      ? await deriveBookingValue(
          "upload",
          cleanClerkUserId,
          requestKey as string,
          env.TICKET_HMAC_SECRET,
        )
      : generateCsprngId("upload", 32);
    const uploadTokenDigest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(uploadToken),
    );
    const uploadTokenHash = Array.from(new Uint8Array(uploadTokenDigest))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    const resolvedAttendeeEmail = cleanAttendeeEmail || authenticatedEmail;
    const releaseCategoryHoldFor = async (holdReference: string) => {
      if (!env.EVENT_INVENTORY || !env.TICKET_HMAC_SECRET) return;
      const stub = env.EVENT_INVENTORY.get(env.EVENT_INVENTORY.idFromName("viramayak-2026"));
      const signedRelease = await createInventoryDoRequest(
        "/category-hold/release",
        { ownerId: cleanClerkUserId, referenceCode: holdReference },
        env.TICKET_HMAC_SECRET,
      );
      const response = await stub.fetch(signedRelease);
      if (!response.ok) throw new Error("Inventory hold release was not accepted.");
    };
    const replayReservation = async (): Promise<Response | null> => {
      if (!requestKey) return null;
      const existing: any = await env.DB.prepare(
        "SELECT id, clerk_user_id, reference_code, amount_due, quantity, status, seat_numbers_json, expires_at FROM orders WHERE id = ? AND clerk_user_id = ?",
      )
        .bind(orderId, cleanClerkUserId)
        .first();
      if (!existing) return null;
      ctx.waitUntil(releaseCategoryHoldFor(String(existing.reference_code || "")).catch(() =>
        console.warn("[CATEGORY_HOLD_RELEASE_PENDING]")));
      const audit: any = await env.DB.prepare(
        "SELECT details FROM audit_logs WHERE target_order_id = ? AND action = 'ORDER_INVENTORY_RESERVED' ORDER BY id DESC LIMIT 1",
      )
        .bind(orderId)
        .first();
      if (!audit || JSON.parse(audit.details).requestHash !== requestHash) {
        return jsonResponse(
          { error: "Your booking details have changed. Refresh before booking again." },
          409,
        );
      }
      const expiry = Date.parse(
        String(existing.expires_at).replace(" ", "T") +
          (String(existing.expires_at).includes("Z") ? "" : "Z"),
      );
      if (
        existing.status !== "PENDING_UPLOAD" ||
        !Number.isFinite(expiry) ||
        expiry <= Date.now()
      ) {
        return jsonResponse(
          {
            error: "This booking has already been processed. Check My Tickets.",
            code: "INTENT_CLOSED",
          },
          409,
        );
      }
      return jsonResponse({
        success: true,
        orderId,
        uploadToken,
        replayed: true,
        order: {
          id: existing.id,
          reference_code: existing.reference_code,
          amount_due: existing.amount_due,
          quantity: existing.quantity,
          seats: JSON.parse(existing.seat_numbers_json || "[]"),
          expires_at: existing.expires_at,
          status: existing.status,
        },
      });
    };
    const replay = await replayReservation();
    if (replay) return replay;
    // Phase 4: Per-NIC / Per-phone reservation rate limiting (max 25 reservations per NIC or phone within 1 hour)
    const MAX_RESERVATIONS_PER_WINDOW = 25;
    const cleanAttendeePhone = attendeePhone || null;
    const normalizedPhone = cleanAttendeePhone
      ? cleanAttendeePhone.replace(/[\s\-()]/g, "").replace(/^(?:0094|\+94)/, "0")
      : null;
    if (cleanAttendeeNic || cleanAttendeePhone) {
      const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      let rateLimitHit = false;
      let rateLimitReason = "";

      if (cleanAttendeeNic) {
        const nicCheck: any = await env.DB.prepare(
          `
            SELECT COUNT(*) as cnt FROM orders
            WHERE attendee_nic = ?
              AND status NOT IN ('EXPIRED', 'REJECTED')
              AND NOT (status = 'PENDING_UPLOAD' AND datetime(expires_at) <= datetime('now'))
              AND created_at >= datetime(?)
          `,
        )
          .bind(cleanAttendeeNic, oneHourAgo)
          .first();
        if (nicCheck && nicCheck.cnt >= MAX_RESERVATIONS_PER_WINDOW) {
          rateLimitHit = true;
          rateLimitReason = `NIC has already made ${MAX_RESERVATIONS_PER_WINDOW} or more reservations in the last hour.`;
        }
      }

      if (!rateLimitHit && normalizedPhone) {
        const phoneCheck: any = await env.DB.prepare(
          `
            SELECT COUNT(*) as cnt FROM orders
            WHERE attendee_phone = ?
              AND status NOT IN ('EXPIRED', 'REJECTED')
              AND NOT (status = 'PENDING_UPLOAD' AND datetime(expires_at) <= datetime('now'))
              AND created_at >= datetime(?)
          `,
        )
          .bind(normalizedPhone, oneHourAgo)
          .first();
        if (phoneCheck && phoneCheck.cnt >= MAX_RESERVATIONS_PER_WINDOW) {
          rateLimitHit = true;
          rateLimitReason = `Phone number has already made ${MAX_RESERVATIONS_PER_WINDOW} or more reservations in the last hour.`;
        }
      }

      if (rateLimitHit) {
        await dispatchBundledTask(env, ctx, {
          eventId: generateCsprngId("evt", 8),
          eventType: "ORDER_CANCELLED",
          orderId: "RATE_LIMITED",
          payload: {
            drSyncPayload: {
              eventType: "ORDER_RESERVATION_FAILED",
              orderId: "RATE_LIMITED",
              referenceCode: "N/A",
              attendeeName,
              attendeePhone: cleanAttendeePhone || "",
              attendeeEmail: cleanAttendeeEmail || cleanClerkUserId,
              passDetails: "Rate-limited reservation attempt",
              totalAmount: 0,
              decisionNotes: rateLimitReason,
            },
          },
          actions: ["SYNC_DR"],
          timestamp: Date.now(),
        });
        return jsonResponse(
          {
            error:
              "Too many reservations from this NIC or phone number. Please wait before trying again.",
          },
          429,
        );
      }
    }

    const pricedAt = Date.now();
    let primaryCategoryId = validatedInput.primaryCategoryId || "cat_std";
    let totalAmount = 0;
    let offerApplied = false;
    let totalQty = 1;
    let itemsJson: string | null = null;
    const consolidatedMap = new Map<string, number>();
    const catMap = new Map<string, { price: number; available: number }>();

    if (Array.isArray(items) && items.length > 0) {
      // Validate items
      for (const it of items) {
        const itemQty = Math.max(1, Math.min(10, Math.floor(Number(it.quantity) || 1)));
        consolidatedMap.set(it.categoryId, (consolidatedMap.get(it.categoryId) || 0) + itemQty);
      }

      itemsJson = JSON.stringify(items);
      const catIds = Array.from(consolidatedMap.keys());
      const placeholders = catIds.map(() => "?").join(",");
      const { results: dbCats } = await env.DB.prepare(
        `SELECT id, name, price, available_seats FROM ticket_categories WHERE is_active = 1 AND id IN (${placeholders})`,
      )
        .bind(...catIds)
        .all();
      for (const category of (dbCats || []) as any[]) {
        const original = Number(category.price);
        const price = ticketPrice(original, pricedAt, consolidatedMap.get(category.id) ?? 0);
        offerApplied ||= price !== original;
        catMap.set(category.id, {
          price,
          available: Number(category.available_seats),
        });
      }
      if (catMap.size !== catIds.length) {
        return jsonResponse(
          { error: "One or more selected pass categories are unavailable." },
          409,
        );
      }

      totalQty = 0;
      totalAmount = 0;
      for (const [cId, qty] of consolidatedMap.entries()) {
        const catInfo = catMap.get(cId);
        const price = catInfo ? catInfo.price : 1000;
        totalQty += qty;
        totalAmount += price * qty;
      }
      primaryCategoryId = items[0].categoryId;
    } else {
      const requestedQty = Math.max(1, Math.min(10, Math.floor(Number(items[0]?.quantity) || 1)));
      const category: any = await env.DB.prepare("SELECT * FROM ticket_categories WHERE id = ?")
        .bind(primaryCategoryId)
        .first();
      if (category) {
        const original = Number(category.price);
        const price = ticketPrice(original, pricedAt, requestedQty);
        offerApplied ||= price !== original;
        catMap.set(primaryCategoryId, {
          price,
          available: Number(category.available_seats),
        });
      }
      totalAmount = (catMap.get(primaryCategoryId)?.price ?? ticketPrice(1000, pricedAt, requestedQty)) * requestedQty;
      totalQty = requestedQty;
      consolidatedMap.set(primaryCategoryId, requestedQty);
    }

    if (offerApplied) itemsJson = JSON.stringify(items.map((item, index) =>
      index === 0 ? { ...item, offer: "15/16" } : item,
    ));

    const expectedAmount = (rawBody as { expectedAmount?: unknown }).expectedAmount;
    if (expectedAmount !== undefined && expectedAmount !== totalAmount) {
      return jsonResponse({ code: "PRICE_CHANGED", error: "The ticket price changed. If you already transferred money, contact support before making another payment." }, 409);
    }

    const reservations = Array.from(consolidatedMap.entries()).map(([catId, qty]) => ({
      catId,
      qty,
    }));
    // Use the validated category key that was checked against D1, rather than
    // carrying through the original request value into orders.category_id.
    primaryCategoryId = reservations[0]?.catId || primaryCategoryId;

    // Reserve every requested category in one conditional D1 statement so a
    // multi-category order cannot partially decrement when one category sells out.
    const categoryIds = reservations.map((reservation) => reservation.catId);
    const categoryPlaceholders = categoryIds.map(() => "?").join(",");
    const caseBranches = reservations.map(() => "WHEN ? THEN ?").join(" ");
    const availabilityPredicates = reservations
      .map(() => "(id = ? AND available_seats >= ?)")
      .join(" OR ");
    const reservationBindings = [
      ...reservations.flatMap((reservation) => [reservation.catId, reservation.qty]),
      ...categoryIds,
      ...reservations.flatMap((reservation) => [reservation.catId, reservation.qty]),
      reservations.length,
    ];
    const reserveStmt = env.DB.prepare(
      `UPDATE ticket_categories
       SET available_seats = available_seats - CASE id ${caseBranches} ELSE 0 END
       WHERE id IN (${categoryPlaceholders})
         AND (SELECT COUNT(*) FROM ticket_categories WHERE ${availabilityPredicates}) = ?`,
    ).bind(...reservationBindings);

    // Category reservations use the same guarded D1 ledger without seat assignment.
    const confirmedSeatLabels: string[] = [];
    const finalExpiryMs = Date.now() + 15 * 60_000;
    const finalExpiryStr = new Date(finalExpiryMs).toISOString();

    // 2. Insert order with collision retry loop (up to 3 attempts)
    let refCode: string;
    if (typeof referenceCode === "string" && /^VMK[2-9A-HJ-NP-Z]{5}$/i.test(referenceCode.trim())) {
      refCode = referenceCode.trim().toUpperCase();
    } else {
      refCode = generateMeaningfulRefCode();
    }

    if (!env.EVENT_INVENTORY || !env.TICKET_HMAC_SECRET) {
      return jsonResponse({ error: "Ticket availability is temporarily unavailable. Please retry shortly." }, 503);
    }
    const inventoryStub = env.EVENT_INVENTORY.get(env.EVENT_INVENTORY.idFromName("viramayak-2026"));
    const acquireCategoryHoldFor = async (holdReference: string) => inventoryStub.fetch(
      await createInventoryDoRequest("/category-hold/acquire", {
        ownerId: cleanClerkUserId, referenceCode: holdReference, orderId,
        items: reservations.map((item) => ({ categoryId: item.catId, quantity: item.qty })),
        durationMinutes: 15,
      }, env.TICKET_HMAC_SECRET!),
    );
    try {
      const holdResponse = await acquireCategoryHoldFor(refCode);
      if (!holdResponse.ok) {
        const failure = await holdResponse.json().catch(() => ({})) as { code?: string; error?: string };
        return jsonResponse({
          code: failure.code || (holdResponse.status === 409 ? "AVAILABILITY_CHANGED" : "INVENTORY_UNAVAILABLE"),
          error: failure.error || (holdResponse.status === 409
            ? "Those passes just sold out or are being held. Review the updated category counts and try again."
            : "Ticket availability is temporarily unavailable. Please retry shortly."),
        }, holdResponse.status === 409 ? 409 : 503);
      }
    } catch {
      return jsonResponse({ error: "Ticket availability is temporarily unavailable. Please retry shortly." }, 503);
    }
    const releaseCategoryHold = () => releaseCategoryHoldFor(refCode);

    const primaryCatName =
      reservations.length > 0
        ? reservations.map((r) => `${r.catId} x${r.qty}`).join(", ")
        : primaryCategoryId;
    const creationTask: BundledTaskMessage = {
      eventId: generateCsprngId("evt", 8),
      eventType: "ORDER_CREATED",
      orderId,
      payload: {
        drSyncPayload: {
          eventType: "ORDER_RESERVED",
          orderId,
          referenceCode: refCode,
          attendeeName,
          attendeePhone,
          attendeeEmail: cleanAttendeeEmail || cleanClerkUserId,
          passDetails: primaryCatName,
          totalAmount,
          slipKey: "PENDING_UPLOAD",
          seats: confirmedSeatLabels,
          decisionNotes: `${offerApplied ? "(15/16 Offer) " : ""}Reserved ${totalQty} pass(es) for ${attendeeName}. ${confirmedSeatLabels.length > 0 ? `Seats: ${confirmedSeatLabels.join(", ")}. ` : ""}Awaiting deposit slip upload.`,
        },
      },
      actions: ["SYNC_DR"],
      timestamp: Date.now(),
    };

    let inserted = false;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const insertStmt = env.DB.prepare(
            `
              INSERT INTO orders (
                id, clerk_user_id, attendee_email, category_id, reference_code, quantity,
                amount_due, status, attendee_name, attendee_phone, attendee_nic,
                student_reg_no,
                items_json, seat_numbers_json, upload_token_hash,
                expires_at, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING_UPLOAD', ?, ?, ?, ?, ?, ?, ?, datetime(?), datetime('now'), datetime('now'))
            `,
          ).bind(
            orderId,
            cleanClerkUserId,
            resolvedAttendeeEmail,
            primaryCategoryId,
            refCode,
            totalQty,
            totalAmount,
            attendeeName,
            normalizedPhone || attendeePhone,
            cleanAttendeeNic || "",
            studentRegNo || null,
            itemsJson,
            null,
            uploadTokenHash,
            finalExpiryStr,
          );
          const statements = [
            reserveStmt,
            assertPreviousWrite(
              env.DB,
              reservations.length,
              cleanClerkUserId,
              "ORDER_INVENTORY_RESERVED",
              orderId,
              { requestHash },
            ),
            insertStmt,
          ];
          creationTask.payload.drSyncPayload.referenceCode = refCode;
          statements.push(
            ...prepareOrderItems(
              env.DB,
              orderId,
              reservations.map((item) => ({
                categoryId: item.catId,
                quantity: item.qty,
                unitPrice: catMap.get(item.catId)!.price,
              })),
            ),
          );
          statements.push(prepareOutboxTask(env.DB, creationTask));
          await env.DB.batch(statements);
          inserted = true;
          break;
        } catch (dbErr: any) {
          if (dbErr?.message?.includes("UNIQUE") || dbErr?.message?.includes("reference_code")) {
            const replay = await replayReservation();
            if (replay) return replay;
            const priorRefCode = refCode;
            await releaseCategoryHoldFor(priorRefCode).catch(() => console.warn("[CATEGORY_HOLD_RELEASE_PENDING]"));
            refCode = generateMeaningfulRefCode(); // retry with new ref code
            const retryHold = await acquireCategoryHoldFor(refCode);
            if (!retryHold.ok) {
              const failure = await retryHold.json().catch(() => ({})) as { code?: string; error?: string };
              return jsonResponse({
                code: failure.code || "AVAILABILITY_CHANGED",
                error: failure.error || "Those passes just sold out. Review the updated category counts and try again.",
              }, retryHold.status === 409 ? 409 : 503);
            }
          } else {
            throw dbErr;
          }
        }
      }
    } catch (insertErr: unknown) {
      const replay = await replayReservation();
      if (replay) return replay;
      if (isAtomicWriteConflict(insertErr)) {
        ctx.waitUntil(releaseCategoryHold().catch(() => console.warn("[CATEGORY_HOLD_RELEASE_PENDING]")));
        return jsonResponse({ code: "AVAILABILITY_CHANGED", error: "Those passes just sold out. Review the updated category counts and try again." }, 409);
      }
      reportRequestError(insertErr, env, ctx, request, "order_create");
      const errorMessage =
        insertErr instanceof Error ? insertErr.message : "Database operation failed";
      console.error("[Order Create] Atomic reservation failed:", errorMessage);
      const primaryCatName =
        reservations.length > 0
          ? reservations.map((r) => `${r.catId} x${r.qty}`).join(", ")
          : primaryCategoryId;
      await dispatchBundledTask(env, ctx, {
        eventId: generateCsprngId("evt", 8),
        eventType: "ORDER_CANCELLED",
        orderId,
        payload: {
          drSyncPayload: {
            eventType: "ORDER_RESERVATION_FAILED",
            orderId,
            referenceCode: refCode,
            attendeeName,
            attendeePhone,
            attendeeEmail: cleanAttendeeEmail || cleanClerkUserId,
            passDetails: primaryCatName,
            totalAmount,
            decisionNotes: `Order creation failed due to database error: ${errorMessage}. Seat inventory rolled back.`,
          },
        },
        actions: ["SYNC_DR"],
        timestamp: Date.now(),
      });
      // Keep database diagnostics in server logs; return a generic booking error to clients.
      console.error("[Order Create] DB insert error:", errorMessage, {
        orderId,
        refCode,
        categoryId: primaryCategoryId,
        validatedCategoryIds: reservations.map((reservation) => reservation.catId),
      });
      ctx.waitUntil(releaseCategoryHold().catch(() => console.warn("[CATEGORY_HOLD_RELEASE_PENDING]")));
      return jsonResponse(
        {
          error:
            "Your booking could not be processed. Please try again or contact our support team.",
        },
        500,
      );
    }

    if (!inserted) {
      ctx.waitUntil(releaseCategoryHold().catch(() => console.warn("[CATEGORY_HOLD_RELEASE_PENDING]")));
      return jsonResponse({ error: "Failed to generate a booking reference. Please retry." }, 500);
    }

    ctx.waitUntil(releaseCategoryHold().catch(() => console.warn("[CATEGORY_HOLD_RELEASE_PENDING]")));

    console.info(JSON.stringify({ event: "order_created", ...(offerApplied ? { message: "(15/16 Offer) Order created" } : {}), service: "viramayak-backbone", order_id: orderId, tickets: totalQty }));

    ctx.waitUntil(
      dispatchBundledTask(env, ctx, creationTask).catch((error) =>
        console.error("[ORDER_OUTBOX_PUBLISH_PENDING]", error),
      ),
    );

    return jsonResponse({
      success: true,
      orderId,
      uploadToken,
      order: {
        id: orderId,
        reference_code: refCode,
        amount_due: totalAmount,
        quantity: totalQty,
        seats: confirmedSeatLabels,
        expires_at: finalExpiryStr,
      },
      referenceCode: refCode,
      amountDue: totalAmount,
      seats: confirmedSeatLabels,
    });
  }

  // POST /api/order/upload-slip or /api/orders/upload-slip
  if (
    (url.pathname === "/api/order/upload-slip" || url.pathname === "/api/orders/upload-slip") &&
    request.method === "POST"
  ) {
    if (!env.BUCKET || !env.DB) {
      return jsonResponse(
        { error: "Receipt upload is temporarily unavailable. Please try again." },
        500,
      );
    }

    const formData = await parseFormDataLimited(request, 2 * 1024 * 1024 + 64 * 1024);

    const { orderId, slipFile } = validateSlipUploadFormData(formData);
    const slipContentType = await detectRasterImageType(slipFile);
    if (!slipContentType) {
      return jsonResponse({ error: "Only valid JPEG, PNG, or WebP images are accepted." }, 400);
    }
    if (slipContentType !== slipFile.type) {
      return jsonResponse(
        { error: "The uploaded image content does not match its file type." },
        400,
      );
    }
    const uploadToken = formData.get("uploadToken")?.toString() || "";
    const uploadAuthHeader = request.headers.get("Authorization") || "";
    const uploadClerkToken = uploadAuthHeader.startsWith("Bearer ")
      ? uploadAuthHeader.slice(7).trim()
      : "";
    const uploadIdentity = uploadClerkToken ? await verifyClerkJwt(uploadClerkToken, env) : null;
    if (uploadClerkToken && (!uploadIdentity?.valid || !uploadIdentity.userId)) {
      return jsonResponse({ error: "Please sign in again to continue." }, 401);
    }

    const existingOrder: any = await env.DB.prepare(
      `SELECT id, clerk_user_id, upload_token_hash, status, verification_attempt, slip_r2_key,
              slip_ocr_text, attendee_name, attendee_phone, attendee_email, reference_code,
              quantity, amount_due, version, category_id, telegram_message_id, telegram_chat_id,
              COALESCE(datetime(rejection_grace_until) > datetime('now'), 0) AS grace_open
       FROM orders WHERE id = ?`,
    )
      .bind(orderId)
      .first();

    if (!existingOrder) {
      return jsonResponse({ error: "Order not found" }, 404);
    }

    const uploadTokenDigest = uploadToken
      ? await crypto.subtle.digest("SHA-256", new TextEncoder().encode(uploadToken))
      : null;
    const submittedTokenHash = uploadTokenDigest
      ? Array.from(new Uint8Array(uploadTokenDigest))
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join("")
      : "";
    let tokenMatches = Boolean(
      existingOrder.upload_token_hash &&
      submittedTokenHash &&
      existingOrder.upload_token_hash.length === submittedTokenHash.length,
    );
    if (tokenMatches) {
      let difference = 0;
      for (let index = 0; index < submittedTokenHash.length; index++) {
        difference |=
          submittedTokenHash.charCodeAt(index) ^ existingOrder.upload_token_hash.charCodeAt(index);
      }
      tokenMatches = difference === 0;
    }
    const ownsBySession = Boolean(
      uploadIdentity?.userId && uploadIdentity.userId === existingOrder.clerk_user_id,
    );
    if (!ownsBySession && !tokenMatches) {
      return jsonResponse(
        { error: "This booking is unavailable. Sign in again and check My Tickets." },
        404,
      );
    }

    if (existingOrder.status === "REJECTED_GRACE" && !existingOrder.grace_open) {
      return jsonResponse({ error: "The deadline to submit a corrected receipt has passed." }, 409);
    }

    // Preserve the previous receipt when the customer replaces it.
    const isReupload =
      (existingOrder.status === "REJECTED_GRACE" || existingOrder.status === "UNDER_REVIEW") &&
      Boolean(existingOrder.slip_r2_key);
    const currentAttempt = existingOrder.verification_attempt || 1;
    const attemptNum = isReupload ? currentAttempt + 1 : 1;
    const slipExtension = slipContentType === "image/jpeg" ? "jpg" : slipContentType.slice(6);
    const r2Key = isReupload
      ? `slips/${orderId}_reupload_v${attemptNum}_${generateCsprngId("receipt", 16)}.${slipExtension}`
      : `slips/${orderId}_initial_${generateCsprngId("receipt", 16)}.${slipExtension}`;

    const buffer = await slipFile.arrayBuffer();

    await env.BUCKET.put(r2Key, buffer, {
      httpMetadata: { contentType: slipContentType },
    });

    const slipTask: BundledTaskMessage = {
      eventId: generateCsprngId("evt", 8),
      eventType: "SLIP_UPLOADED",
      orderId,
      payload: {
        slipKey: r2Key,
        receiptReplaced: isReupload,
        drSyncPayload: {
          eventType: isReupload ? "SLIP_REUPLOAD" : "SLIP_SUBMITTED",
          orderId,
          referenceCode: existingOrder.reference_code,
          attendeeName: existingOrder.attendee_name,
          attendeePhone: existingOrder.attendee_phone || "",
          attendeeEmail: existingOrder.attendee_email || "",
          totalAmount: existingOrder.amount_due,
          slipKey: r2Key,
          decisionNotes: `Receipt uploaded for review (attempt ${attemptNum}).`,
        },
      },
      actions: ["SYNC_DR", "RUN_SLIP_OCR", "SEND_TELEGRAM_PENDING"],
      timestamp: Date.now(),
    };
    // Commit the guarded transition and its durable follow-up work together.
    try {
      const existingVersion = typeof existingOrder.version === "number" ? existingOrder.version : 0;
      const updateStmt = env.DB.prepare(
        `
        UPDATE orders
        SET version = version + 1, previous_slip_r2_key = CASE WHEN ? = 1 THEN slip_r2_key ELSE previous_slip_r2_key END,
            previous_slip_ocr_text = CASE WHEN ? = 1 THEN slip_ocr_text ELSE previous_slip_ocr_text END,
            verification_attempt = ?,
            slip_r2_key = ?,
            slip_ocr_text = NULL,
            status = 'UNDER_REVIEW',
            updated_at = datetime('now')
        WHERE id = ? AND (version = ? OR (version IS NULL AND ? = 0))
          AND (
            (status = 'PENDING_UPLOAD' AND datetime(expires_at) > datetime('now'))
            OR (status = 'UNDER_REVIEW' AND (locked_by_verifier_id IS NULL OR datetime(lock_expires_at) <= datetime('now')))
            OR (status = 'REJECTED_GRACE' AND datetime(rejection_grace_until) > datetime('now'))
          )
        `,
      ).bind(
        isReupload ? 1 : 0,
        isReupload ? 1 : 0,
        attemptNum,
        r2Key,
        orderId,
        existingVersion,
        existingVersion,
      );
      await env.DB.batch([
        updateStmt,
        assertPreviousWrite(
          env.DB,
          1,
          existingOrder.clerk_user_id || "guest",
          "SLIP_ACCEPTED",
          orderId,
        ),
        prepareOutboxTask(env.DB, slipTask),
      ]);
    } catch (error) {
      // Do not delete saved evidence after an ambiguous commit response.
      const committed: any = await env.DB.prepare(
        "SELECT slip_r2_key, previous_slip_r2_key FROM orders WHERE id = ?",
      )
        .bind(orderId)
        .first();
      if (committed?.slip_r2_key !== r2Key && committed?.previous_slip_r2_key !== r2Key) {
        await env.BUCKET.delete(r2Key).catch(() =>
          console.error("[SLIP_ORPHAN_CLEANUP_PENDING]", { orderId }),
        );
        if (!isAtomicWriteConflict(error)) throw error;
        return jsonResponse(
          {
            error:
              "The reservation expired, is being reviewed, or changed during upload. Refresh My Tickets and retry.",
          },
          409,
        );
      }
    }

    // Phase 2 Blueprint Handshake: Transition seats in DO to PENDING (Indefinite Review Hold)
    if (env.EVENT_INVENTORY) {
      try {
        const doId = env.EVENT_INVENTORY.idFromName("viramayak-2026");
        const stub = env.EVENT_INVENTORY.get(doId);
        ctx.waitUntil(
          stub.fetch(
            new Request("https://event-inventory/mark-pending", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ orderId }),
            }),
          ),
        );
      } catch (doErr) {
        console.error("[SLIP_UPLOAD_DO_MARK_PENDING_ERROR]", doErr);
      }
    }

    ctx.waitUntil(
      dispatchBundledTask(env, ctx, slipTask).catch(() =>
        console.error("[SLIP_OUTBOX_PUBLISH_PENDING]", { orderId }),
      ),
    );

    return jsonResponse({
      success: true,
      orderId,
      slipKey: r2Key,
      status: "UNDER_REVIEW",
      message: "Bank deposit slip uploaded successfully. Order submitted for review.",
    });
  }

  // GET /api/order/status or /api/orders/status?ref=VMKXXXX or ?id=ord_xxx; Clerk JWT is header-only.

  if (
    (url.pathname === "/api/order/status" || url.pathname === "/api/orders/status") &&
    request.method === "GET"
  ) {
    if (!env.DB) {
      return jsonResponse(
        { error: "This service is temporarily unavailable. Please try again." },
        500,
      );
    }

    // Verify Clerk JWT — unauthenticated requests get nothing
    const statusAuthHeader = request.headers.get("Authorization") || "";
    // Never accept session tokens from query parameters: URLs leak through logs and referrers.
    const statusClerkToken = statusAuthHeader.startsWith("Bearer ")
      ? statusAuthHeader.slice(7).trim()
      : "";
    if (!statusClerkToken) {
      return jsonResponse({ found: false }, 200);
    }

    const statusDecoded = await verifyClerkJwt(statusClerkToken, env);
    const statusClerkUserId = statusDecoded.userId || null;
    const statusClerkEmail = statusDecoded.email ? statusDecoded.email.toLowerCase() : null;

    if (!statusClerkUserId) {
      // Invalid/expired token → return not found (never reveal data)
      return jsonResponse({ found: false }, 200);
    }

    const ref = url.searchParams.get("ref")?.trim().toUpperCase() || null;
    const id = url.searchParams.get("id")?.trim() || null;
    if (!ref && !id) {
      return jsonResponse({ error: "Enter your booking reference code." }, 400);
    }

    const order: any = await env.DB.prepare(
      `
        SELECT
          o.id, o.clerk_user_id, o.attendee_email, o.reference_code, o.category_id, o.quantity, o.amount_due,
          o.status, o.attendee_name, o.attendee_phone, o.attendee_nic, o.student_reg_no,
          o.rejection_reason, o.rejection_grace_until, o.verification_attempt,
          o.items_json, o.seat_numbers_json, o.created_at, o.expires_at,
          c.name as category_name, c.price as unit_price
        FROM orders o
        LEFT JOIN ticket_categories c ON o.category_id = c.id
        WHERE (? IS NOT NULL AND UPPER(o.reference_code) = UPPER(?))
           OR (? IS NOT NULL AND o.id = ?)
      `,
    )
      .bind(ref, ref, id, id)
      .first();

    if (!order) {
      return jsonResponse({ found: false }, 200);
    }

    // Ownership check — user must own this order (by Clerk user ID or verified email)
    const emailMatches = Boolean(
      typeof order.clerk_user_id === "string" &&
      order.clerk_user_id.startsWith("guest_") &&
      statusClerkEmail &&
      order.attendee_email &&
      order.attendee_email.toLowerCase() === statusClerkEmail,
    );
    const userIdMatches = Boolean(order.clerk_user_id && order.clerk_user_id === statusClerkUserId);

    const statusOwns = userIdMatches || emailMatches;

    if (!statusOwns) {
      // Return same "not found" — never reveal the order exists to a non-owner
      return jsonResponse({ found: false }, 200);
    }

    // Auto-claim / link order to authenticated user if previously guest or dev ID
    if (emailMatches && order.clerk_user_id.startsWith("guest_")) {
      ctx.waitUntil(
        env.DB.prepare(
          "UPDATE orders SET version = version + 1, clerk_user_id = ?, updated_at = datetime('now') WHERE id = ?",
        )
          .bind(statusClerkUserId, order.id)
          .run(),
      );
    }

    // Fetch issued tickets if approved
    let tickets: any[] = [];
    if (order.status === "APPROVED") {
      const { results: ticketRows } = await env.DB.prepare(
        `
          SELECT t.id, t.attendee_name, t.category_id, t.seat_number, t.ticket_token, t.hmac_signature, t.is_used, t.created_at,
                 c.name as category_name, COALESCE(t.unit_price, c.price) as price
          FROM issued_tickets t
          LEFT JOIN ticket_categories c ON t.category_id = c.id
          WHERE t.order_id = ?
          ORDER BY t.rowid ASC
        `,
      )
        .bind(order.id)
        .all();
      tickets = ticketRows || [];
    }

    let parsedSeats: string[] = [];
    try {
      if (order.seat_numbers_json) {
        const s = JSON.parse(order.seat_numbers_json);
        if (Array.isArray(s)) parsedSeats = s;
      }
    } catch {}

    return jsonResponse({
      found: true,
      success: true,
      order: {
        ...order,
        seats: parsedSeats,
      },
      tickets,
    });
  }

  // GET /api/order/user-orders or /api/orders/user-orders; always scope by verified Clerk identity.
  if (
    (url.pathname === "/api/order/user-orders" || url.pathname === "/api/orders/user-orders") &&
    request.method === "GET"
  ) {
    if (!env.DB) {
      return jsonResponse(
        { error: "This service is temporarily unavailable. Please try again." },
        500,
      );
    }

    // Verify Clerk JWT to ensure the userId param matches the authenticated user
    const uoAuthHeader = request.headers.get("Authorization") || "";
    const uoClerkToken = uoAuthHeader.startsWith("Bearer ") ? uoAuthHeader.slice(7).trim() : "";

    let uoClerkUserId: string | null = null;
    let uoClerkEmail: string | null = null;
    if (uoClerkToken) {
      const uoDecoded = await verifyClerkJwt(uoClerkToken, env);
      uoClerkUserId = uoDecoded.userId || null;
      uoClerkEmail = uoDecoded.email || null;
    }

    // Authenticate the caller before returning their order and ticket records.
    if (!uoClerkUserId && !uoClerkEmail) {
      return jsonResponse({ error: "Please sign in to view your orders." }, 401);
    }

    // Always use the verified Clerk identity strictly from JWT — ignore any spoofable query params
    const lookupId = uoClerkUserId || "";
    const lookupEmail = uoClerkEmail ? uoClerkEmail.toLowerCase() : "";
    // Receipt recovery uses the verified owner session, never a recovered upload
    // capability. Keep the default listing unchanged for existing consumers.
    const includePending = url.searchParams.get("includePending") === "1";

    if (!lookupId && !lookupEmail) {
      return jsonResponse({ success: true, orders: [] });
    }

    const { results: orders } = await env.DB.prepare(
      `
        SELECT
          o.id, o.reference_code, o.category_id, o.quantity, o.amount_due,
          o.status, o.attendee_name, o.attendee_phone, o.attendee_nic, o.attendee_email, o.student_reg_no,
          o.rejection_reason, o.rejection_grace_until, o.verification_attempt,
          o.items_json, o.seat_numbers_json, o.created_at, o.expires_at,
          c.name as category_name, c.price as unit_price
        FROM orders o
        LEFT JOIN ticket_categories c ON o.category_id = c.id
        WHERE (o.clerk_user_id = ?
           OR (substr(o.clerk_user_id, 1, 6) = 'guest_' AND o.attendee_email = ?))
          AND (o.status != 'PENDING_UPLOAD'
            OR (? = 1 AND o.clerk_user_id = ? AND datetime(o.expires_at) > datetime('now')))
        ORDER BY o.created_at DESC
        LIMIT 20
      `,
    )
      .bind(lookupId, lookupEmail, includePending ? 1 : 0, lookupId)
      .all();

    const formattedOrders = ((orders || []) as any[]).map((ord) => {
      let seats: string[] = [];
      try {
        if (ord.seat_numbers_json) {
          const parsed = JSON.parse(ord.seat_numbers_json);
          if (Array.isArray(parsed)) seats = parsed;
        }
      } catch {}
      return {
        ...ord,
        seats,
      };
    });

    return jsonResponse({
      success: true,
      orders: formattedOrders,
    });
  }

  return null;
}
