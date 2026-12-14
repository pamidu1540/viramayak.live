// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK 2026 - Physical Box Office POS Station Service
 * Issues category/count passes using server prices and one guarded D1 batch.
 * D1 commits category inventory, orders, passes and outbox work atomically.
 * New sales never allocate physical seats or require seat labels.
 */

import { posOfferPrice, ticketPrice } from "../lib/ticket-offer";
import {
  generateMeaningfulRefCode,
  generateTicketHmac,
  generateSecondarySecurityKey,
  generateCsprngId,
} from "../lib/crypto";
import { dispatchBundledTask, type BundledTaskMessage } from "../lib/queue-producer";
import { prepareOutboxTask } from "../lib/task-outbox";
import { prepareOrderItems } from "../lib/order-items";
import { deriveBookingValue, bookingRequestHash } from "../lib/booking-intent";
import { parseJsonLimited } from "../lib/validation";
import { createInventoryDoRequest, releaseInventoryCategoryHold } from "../lib/inventory-do-auth";
import { assertPreviousWrite, isAtomicWriteConflict } from "../lib/atomic-write";
import {
  generateTicketPdf,
  MAX_TICKET_PDF_COUNT,
  type IssuedTicketInfo,
} from "../engines/ticket-pass-engine";

export interface PosRouteContext {
  request: Request;
  env: any;
  ctx: ExecutionContext;
  url: URL;
  zeroTrustEmail: string | null;
  isGate1Passed: boolean;
  isFullyUnlocked: boolean;
  isGate2Passed: boolean;
  secretKey: string;
  adminJsonResponse: (
    data: unknown,
    status?: number,
    extraHeaders?: Record<string, string>,
  ) => Response;
  jsonResponse: (data: unknown, status?: number, extraHeaders?: Record<string, string>) => Response;
}

export async function handlePosRoutes(context: PosRouteContext): Promise<Response | null> {
  const { request, env, ctx, url, zeroTrustEmail, isFullyUnlocked, secretKey, adminJsonResponse } =
    context;

  // Staff availability includes POS-only categories and the same DO holds used for issuance.
  if (url.pathname === "/api/pos/categories" && request.method === "GET") {
    if (!isFullyUnlocked) return adminJsonResponse({ error: "Unlock your station first." }, 401);
    if (!env.DB || !env.EVENT_INVENTORY)
      return adminJsonResponse({ error: "Ticket availability is temporarily unavailable." }, 503);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const stub = env.EVENT_INVENTORY.get(env.EVENT_INVENTORY.idFromName("viramayak-2026"));
      const signed = await createInventoryDoRequest("/category-availability", {}, secretKey);
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new DOMException("POS inventory lookup timed out", "TimeoutError");
          controller.abort(error);
          reject(error);
        }, 5_000);
      });
      const read = async () => {
        const response = await stub.fetch(new Request(signed, { signal: controller.signal }));
        if (!response.ok) throw new Error(`POS inventory returned HTTP ${response.status}`);
        return response.json();
      };
      const data = await Promise.race([read(), deadline]);
      return adminJsonResponse(data, 200, { "Cache-Control": "private, no-store" });
    } catch (error) {
      console.warn("[POS_CATEGORY_COORDINATOR_UNAVAILABLE]", error instanceof Error ? error.name : "UnknownError");
      return adminJsonResponse({ error: "Ticket availability is temporarily unavailable." }, 503);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  // Counter staff print the same issued-ticket PDF as a customer download.
  // This route uses the station cookie, so it does not require the attendee's
  // Clerk session in the POS browser.
  if (url.pathname === "/api/pos/tickets/pdf" && request.method === "GET") {
    if (!isFullyUnlocked) {
      return adminJsonResponse(
        { error: "Sign in with an authorized staff account and enter your PIN." },
        401,
      );
    }
    if (!env.DB)
      return adminJsonResponse(
        { error: "This service is temporarily unavailable. Please try again." },
        503,
      );
    const ref = url.searchParams.get("ref")?.trim();
    if (!ref) return adminJsonResponse({ error: "Missing booking reference" }, 400);
    const order: any = await env.DB.prepare(
      `SELECT o.id, o.reference_code, o.attendee_name, o.quantity, o.amount_due,
              o.bank_tx_ref,
              c.name AS category_name
       FROM orders o LEFT JOIN ticket_categories c ON c.id = o.category_id
       WHERE UPPER(o.reference_code) = UPPER(?) AND o.status = 'APPROVED'
         AND (o.reviewed_by LIKE 'pos%' OR o.bank_tx_ref LIKE 'POS%')`,
    )
      .bind(ref)
      .first();
    if (!order) return adminJsonResponse({ error: "Issued counter order not found" }, 404);
    const { results } = await env.DB.prepare(
      `SELECT t.id, t.ticket_token, t.attendee_name, t.category_id,
              t.hmac_signature, t.is_used, t.seat_number,
              c.name AS category_name, COALESCE(t.unit_price, c.price) AS price
       FROM issued_tickets t LEFT JOIN ticket_categories c ON c.id = t.category_id
       WHERE t.order_id = ? ORDER BY t.rowid ASC`,
    )
      .bind(order.id)
      .all();
    const tickets = ((results || []) as IssuedTicketInfo[]).map((ticket) => ({
      ...ticket,
      price: order.bank_tx_ref === "POS_COMPLIMENTARY" ? 0 : ticket.price,
    }));
    if (tickets.length === 0 || tickets.length !== Number(order.quantity)) {
      return adminJsonResponse({ error: "Issued passes are incomplete" }, 409);
    }
    if (tickets.length > MAX_TICKET_PDF_COUNT) {
      return adminJsonResponse({ error: "Too many passes for one PDF" }, 413);
    }
    try {
      const pdfBytes = await generateTicketPdf(order, tickets);
      return new Response(pdfBytes, {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="VIRAMAYAK_2026_Tickets_${order.reference_code}.pdf"`,
          "Cache-Control": "private, no-store",
          "CDN-Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (error) {
      console.error("[POS PDF ERROR]", error);
      return adminJsonResponse({ error: "Failed to prepare printable passes" }, 500);
    }
  }

  // 1. GET /api/pos/activity (Counter Activity Audit Feed)
  if (
    (url.pathname === "/api/pos/activity" || url.pathname === "/api/admin/pos/activity") &&
    request.method === "GET"
  ) {
    const isStationUnlocked = isFullyUnlocked;
    if (!isStationUnlocked) {
      return adminJsonResponse({ error: "Enter your staff PIN to continue." }, 401);
    }
    if (!env.DB) {
      return adminJsonResponse(
        { error: "This service is temporarily unavailable. Please try again.", activities: [] },
        500,
      );
    }

    try {
      // Historical revocations must remain discoverable beyond the latest sales window.
      const revokedOnly = url.searchParams.get("view") === "revoked" ? 1 : 0;
      const { results } = await env.DB.prepare(
        `
        SELECT o.id, o.reference_code, o.attendee_name, o.attendee_phone, o.amount_due,
               o.seat_numbers_json, o.items_json, o.quantity, o.bank_tx_ref, o.created_at,
               o.status, 'SALE' AS event_type, o.created_at AS activity_at,
               NULL AS reason, NULL AS operator
        FROM orders o
        WHERE (o.clerk_user_id = 'pos_box_office' OR o.reviewed_by LIKE 'pos%' OR o.bank_tx_ref LIKE 'POS%')
          AND (? = 0 OR o.status = 'REVOKED')
        UNION ALL
        SELECT o.id, o.reference_code, o.attendee_name, o.attendee_phone, o.amount_due,
               o.seat_numbers_json, o.items_json, o.quantity, o.bank_tx_ref, o.created_at,
               o.status, 'ORDER_REVOKED' AS event_type, COALESCE(v.created_at, o.updated_at) AS activity_at,
               CASE WHEN json_valid(a.details) THEN json_extract(a.details, '$.reason') ELSE NULL END AS reason,
               a.actor_clerk_id AS operator
        FROM audit_logs a JOIN orders o ON o.id = a.target_order_id
        LEFT JOIN order_revocations v ON v.order_id = o.id
        WHERE a.action = 'ORDER_REVOKED'
          AND (o.clerk_user_id = 'pos_box_office' OR o.reviewed_by LIKE 'pos%' OR o.bank_tx_ref LIKE 'POS%')
          AND (? = 0 OR o.status = 'REVOKED')
        ORDER BY activity_at DESC, event_type DESC, id DESC
        LIMIT 25
      `,
      ).bind(revokedOnly, revokedOnly).all();

      const activities = (results || []).map((r: any) => {
        let seats: string[] = [];
        let items: unknown[] = [];
        try {
          seats = r.seat_numbers_json ? JSON.parse(r.seat_numbers_json) : [];
        } catch {}
        try {
          const parsed = JSON.parse(r.items_json || "[]");
          if (Array.isArray(parsed)) items = parsed;
        } catch {}
        return {
          id: r.id,
          referenceCode: r.reference_code,
          attendeeName: r.attendee_name,
          attendeePhone: r.attendee_phone,
          amountDue: r.amount_due,
          seats,
          quantity: Number(r.quantity),
          items,
          paymentMethod: r.bank_tx_ref?.replace(/^POS_/, "") || "CASH",
          createdAt: r.created_at,
          status: r.status,
          eventType: r.event_type,
          activityAt: r.activity_at,
          reason: r.reason,
          operator: r.operator,
        };
      });

      return adminJsonResponse({ success: true, activities });
    } catch (err: any) {
      console.error("[POS ACTIVITY ERROR]", err);
      return adminJsonResponse({ error: "Failed to load counter activity", activities: [] }, 500);
    }
  }

  // 2. POST /api/pos/issue or /api/admin/pos/issue (Direct Box Office Issuance)
  if (
    (url.pathname === "/api/pos/issue" || url.pathname === "/api/admin/pos/issue") &&
    request.method === "POST"
  ) {
    const isStationUnlocked = isFullyUnlocked;
    if (!isStationUnlocked) {
      return adminJsonResponse({ error: "Enter your staff PIN to continue." }, 401);
    }
    if (!env.DB) {
      return adminJsonResponse(
        { error: "This service is temporarily unavailable. Please try again." },
        500,
      );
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
      seatIds,
      items, // [{ categoryId, quantity }]
      attendeeName,
      attendeePhone,
      attendeeEmail,
      attendeeNic,
      paymentMethod = "CASH",
      applyDiscount = false,
      apply1516Offer = false,
      notes,
    } = body || {};

    let cleanName = (attendeeName || "").toString().trim();
    const cleanPhone = (attendeePhone || "").toString().trim();

    if (!cleanName || cleanName.length < 2 || cleanName.length > 120) {
      return adminJsonResponse(
        { error: "Customer full name must be between 2 and 120 characters." },
        400,
      );
    }
    if (!cleanPhone || cleanPhone.length < 7 || cleanPhone.length > 24) {
      return adminJsonResponse({ error: "Valid mobile phone number is required." }, 400);
    }
    if (!["CASH", "CARD", "COMPLIMENTARY"].includes(paymentMethod)) {
      return adminJsonResponse({ error: "Select a valid payment method." }, 400);
    }
    if (typeof applyDiscount !== "boolean" || typeof apply1516Offer !== "boolean" ||
      (applyDiscount && apply1516Offer) || ((applyDiscount || apply1516Offer) && paymentMethod === "COMPLIMENTARY")) {
      return adminJsonResponse({ error: "Select a valid discount for this payment method." }, 400);
    }
    const cleanEmail = typeof attendeeEmail === "string" ? attendeeEmail.trim().toLowerCase() : "";
    if (cleanEmail && (cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail))) {
      return adminJsonResponse({ error: "Enter a valid email address." }, 400);
    }
    const cleanNic = typeof attendeeNic === "string" ? attendeeNic.trim().toUpperCase() : "";
    if (cleanNic.length > 32) {
      return adminJsonResponse({ error: "Identity number is too long." }, 400);
    }

    // Category sales reserve quantities without assigning auditorium seats.
    if (!Array.isArray(items) || !items.length || seatIds !== undefined || items.some((item: any) => item?.seatIds !== undefined)) {
      return adminJsonResponse({ error: "Choose ticket categories and quantities. Seat allocation is no longer supported." }, 400);
    }
    const requestedCategories = new Map<string, number>();
    for (const item of items) {
      if (!item || typeof item.categoryId !== "string" || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
        return adminJsonResponse({ error: "Each ticket category needs a whole count between 1 and 20." }, 400);
      }
      requestedCategories.set(item.categoryId, (requestedCategories.get(item.categoryId) || 0) + item.quantity);
    }
    const count = [...requestedCategories.values()].reduce((sum, quantity) => sum + quantity, 0);
    if (count < 1 || count > 20) {
      return adminJsonResponse({ error: "Choose between 1 and 20 passes per counter transaction." }, 400);
    }

    const requestKey = body.idempotencyKey;
    if (
      requestKey !== undefined &&
      (typeof requestKey !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(requestKey))
    ) {
      return adminJsonResponse(
        { error: "We couldn't process this sale. Refresh and try again." },
        400,
      );
    }
    const orderId = requestKey
      ? `ord_pos_${(await deriveBookingValue("pos", zeroTrustEmail || "pos_station", requestKey, secretKey)).slice(0, 32)}`
      : generateCsprngId("ord_pos", 8);
    const requestHash = await bookingRequestHash({
      items: [...requestedCategories.entries()].sort(([a], [b]) => a.localeCompare(b)),
      cleanName,
      cleanPhone,
      cleanEmail,
      cleanNic,
      paymentMethod,
      ...(applyDiscount ? { applyDiscount } : {}),
      ...(apply1516Offer ? { apply1516Offer } : {}),
    });
    const replayIssuance = async (): Promise<Response | null> => {
      if (!requestKey) return null;
      const previous: any = await env.DB.prepare(
        "SELECT * FROM orders WHERE id = ? AND status = 'APPROVED' AND clerk_user_id = 'pos_box_office'",
      )
        .bind(orderId)
        .first();
      if (!previous) return null;
      ctx.waitUntil(releaseInventoryCategoryHold(
        env.EVENT_INVENTORY, secretKey, `pos:${orderId}`, String(previous.reference_code || ""),
      ).catch(() => console.warn("[POS_CATEGORY_HOLD_RELEASE_PENDING]")));
      const audit: any = await env.DB.prepare(
        "SELECT details FROM audit_logs WHERE target_order_id = ? AND action = 'POS_INVENTORY_RESERVED' LIMIT 1",
      )
        .bind(orderId)
        .first();
      if (!audit || JSON.parse(audit.details).requestHash !== requestHash)
        return adminJsonResponse(
          { error: "This sale has changed. Refresh before issuing tickets again." },
          409,
        );
      const { results } = await env.DB.prepare(
        `SELECT t.id, t.category_id, t.seat_number, t.attendee_name, COALESCE(t.unit_price,c.price) AS price, c.name
        FROM issued_tickets t LEFT JOIN ticket_categories c ON c.id=t.category_id WHERE t.order_id = ? ORDER BY t.rowid`,
      )
        .bind(orderId)
        .all();
      if (!results || results.length !== Number(previous.quantity))
        return adminJsonResponse(
          { error: "These tickets are incomplete. Contact event support." },
          409,
        );
      return adminJsonResponse({
        success: true,
        replayed: true,
        order: {
          id: orderId,
          referenceCode: previous.reference_code,
          attendeeName: previous.attendee_name,
          attendeePhone: previous.attendee_phone,
          paymentMethod: String(previous.bank_tx_ref || "POS_CASH").replace(/^POS_/, ""),
          totalAmount: previous.amount_due,
          seats: JSON.parse(previous.seat_numbers_json || "[]"),
          tickets: results.map((ticket: any) => ({
            id: ticket.id,
            categoryId: ticket.category_id,
            categoryName: ticket.name,
            seatNumber: ticket.seat_number,
            attendeeName: ticket.attendee_name,
            price: ticket.price,
          })),
        },
      });
    };
    const replay = await replayIssuance();
    if (replay) return replay;
    const passRows = [...requestedCategories].flatMap(([category_id, quantity]) =>
      Array.from({ length: quantity }, () => ({ category_id })),
    );

    // Fetch category pricing & verify inventory
    const catIds = Array.from(new Set(passRows.map((s) => s.category_id)));
    const catPlaceholders = catIds.map(() => "?").join(",");
    const { results: dbCats } = await env.DB.prepare(
      `SELECT id, name, price, available_seats FROM ticket_categories WHERE is_active = 1 AND id IN (${catPlaceholders})`,
    )
      .bind(...catIds)
      .all();

    const categoryInfoMap = new Map<string, any>(((dbCats as any[]) || []).map((c) => [c.id, c]));
    if (categoryInfoMap.size !== catIds.length) {
      return adminJsonResponse({ error: "A selected category is no longer available." }, 400);
    }
    const ticketCount = passRows.length;


    // Count passes per category
    const countsPerCategory = new Map<string, number>();
    for (const s of passRows) {
      countsPerCategory.set(s.category_id, (countsPerCategory.get(s.category_id) || 0) + 1);
    }

    const prices = new Map(catIds.map(id => {
      const original = Number(categoryInfoMap.get(id).price);
      return [id, paymentMethod === "COMPLIMENTARY" ? 0 : (apply1516Offer
        ? posOfferPrice(original, countsPerCategory.get(id) ?? 0)
        : ticketPrice(original, applyDiscount))];
    }));
    const discounted = paymentMethod !== "COMPLIMENTARY" &&
      catIds.some(id => prices.get(id) !== Number(categoryInfoMap.get(id).price));
    const offerApplied = apply1516Offer && discounted;
    if (discounted) {
      cleanName = apply1516Offer ? "(15/16 Offer) " + cleanName : cleanName + " (11.11 Discount)";
    }
    let calculatedTotal = 0;
    const itemsSummary: any[] = [];
    for (const [cId, count] of countsPerCategory.entries()) {
      const cat = categoryInfoMap.get(cId);
      const price = prices.get(cId)!;
      calculatedTotal += price * count;
      itemsSummary.push({
        categoryId: cId,
        name: cat?.name || cId,
        quantity: count,
        price,
      });
    }

    // Amount is derived from current server-side category pricing. Never trust
    // a browser-supplied total for a counter sale.
    const totalAmount = calculatedTotal;
    if (body?.expectedAmount !== undefined && body.expectedAmount !== totalAmount) {
      return adminJsonResponse({ error: "The ticket price changed. Review the updated total before issuing passes." }, 409);
    }

    const refCode = generateMeaningfulRefCode();
    const seatLabels: string[] = [];
    const seatLabelsJson = JSON.stringify(seatLabels);
    const primaryCat = catIds[0];

    // Prepare all durable writes before applying them. The guarded statements run
    // in one D1 batch so a concurrent sale cannot partially consume inventory.
    const issuedTickets: any[] = [];
    const ticketRows: Array<{ values: unknown[] }> = [];

    for (let i = 0; i < passRows.length; i++) {
      const s = passRows[i];
      const ticketId = generateCsprngId("tkt", 8);
      const ticketToken = generateCsprngId("v1_tk", 12);
      const seatLabel = null;
      const cat = categoryInfoMap.get(s.category_id);
      const price = prices.get(s.category_id)!;

      const ticketHmac = await generateTicketHmac(
        {
          ticketId,
          orderId,
          categoryId: s.category_id,
          attendeeName: cleanName,
        },
        secretKey,
      );
      const secondaryKey = generateSecondarySecurityKey();

      ticketRows.push({
        values: [
          ticketId,
          orderId,
          s.category_id,
          cleanName,
          ticketToken,
          ticketHmac,
          secondaryKey,
          seatLabel,
          price,
        ],
      });

      issuedTickets.push({
        id: ticketId,
        categoryId: s.category_id,
        categoryName: cat?.name || "Admission Pass",
        seatNumber: seatLabel,
        price,
        attendeeName: cleanName,
      });
    }

    const posTask: BundledTaskMessage = {
      eventId: generateCsprngId("evt", 8),
      eventType: "POS_TICKET_ISSUED",
      orderId,
      payload: {
        drSyncPayload: {
          eventType: "POS_TICKET_ISSUED",
          orderId,
          referenceCode: refCode,
          attendeeName: cleanName,
          attendeePhone: cleanPhone,
          passDetails: itemsSummary.map((item) => `${item.name} × ${item.quantity}`).join(", "),
          seats: seatLabels,
          totalAmount,
          decisionNotes: `${offerApplied ? "(15/16 Offer) " : ""}Box Office Counter (${paymentMethod}) by ${zeroTrustEmail || "pos_station"}${notes ? ` - ${String(notes).slice(0, 200)}` : ""}`,
        },
      },
      actions: ["SYNC_DR"],
      timestamp: Date.now(),
    };

    const categoryEntries = Array.from(countsPerCategory.entries());
    const categoryPlaceholders = categoryEntries.map(() => "?").join(", ");
    const categoryCase = categoryEntries.map(() => "WHEN ? THEN ?").join(" ");
    const categorySufficiency = categoryEntries
      .map(() => "(id = ? AND available_seats >= ?)")
      .join(" OR ");
    const categoryUpdate = env.DB.prepare(
      `UPDATE ticket_categories
       SET available_seats = available_seats - CASE id ${categoryCase} ELSE 0 END
       WHERE id IN (${categoryPlaceholders})
         AND (SELECT COUNT(*) FROM ticket_categories WHERE is_active = 1 AND (${categorySufficiency})) = ?`,
    ).bind(
      ...categoryEntries.flatMap(([id, count]) => [id, count]),
      ...categoryEntries.map(([id]) => id),
      ...categoryEntries.flatMap(([id, count]) => [id, count]),
      categoryEntries.length,
    );

    const orderInsert = env.DB.prepare(
      `INSERT INTO orders (
        id, clerk_user_id, attendee_email, category_id, reference_code, quantity,
        amount_due, status, attendee_name, attendee_phone, attendee_nic,
        items_json, seat_numbers_json, bank_tx_ref, reviewed_by, verified_at,
        expires_at, created_at, updated_at
      ) VALUES (?, 'pos_box_office', ?, ?, ?, ?, ?, 'APPROVED', ?, ?, ?, ?, ?, ?, ?,
        datetime('now'), datetime('now', '+30 days'), datetime('now'), datetime('now'))`,
    ).bind(
      orderId,
      cleanEmail || null,
      primaryCat,
      refCode,
      ticketCount,
      totalAmount,
      cleanName,
      cleanPhone,
      cleanNic || null,
      JSON.stringify(itemsSummary.map((item, index) =>
        offerApplied && index === 0 ? { ...item, offer: "15/16" } : item,
      )),
      seatLabelsJson,
      `POS_${paymentMethod}`,
      zeroTrustEmail || "pos_station",
    );

    const ticketInsertStmts = ticketRows.map(({ values }) =>
      env.DB.prepare(
        `INSERT INTO issued_tickets (
        id, order_id, clerk_user_id, category_id, attendee_name,
        ticket_token, hmac_signature, secondary_security_key, is_used, created_at, seat_number
        , unit_price) SELECT ?, ?, 'pos_box_office', ?, ?, ?, ?, ?, 0, datetime('now'), ?, ?
          WHERE EXISTS (SELECT 1 FROM orders WHERE id = ?)`,
      ).bind(...values, orderId),
    );

    if (!env.EVENT_INVENTORY || !secretKey) {
      return adminJsonResponse({ error: "Ticket availability is temporarily unavailable. Please retry shortly." }, 503);
    }
    const inventoryOwner = `pos:${orderId}`;
    const inventoryStub = env.EVENT_INVENTORY.get(env.EVENT_INVENTORY.idFromName("viramayak-2026"));
    try {
      const holdResponse = await inventoryStub.fetch(await createInventoryDoRequest("/category-hold/acquire", {
        ownerId: inventoryOwner,
        referenceCode: refCode,
        orderId,
        items: categoryEntries.map(([categoryId, quantity]) => ({ categoryId, quantity })),
        durationMinutes: 2,
      }, secretKey));
      if (!holdResponse.ok) {
        const failure = await holdResponse.json().catch(() => ({})) as { code?: string; error?: string };
        return adminJsonResponse({
          code: failure.code || (holdResponse.status === 409 ? "AVAILABILITY_CHANGED" : "INVENTORY_UNAVAILABLE"),
          error: failure.error || (holdResponse.status === 409
            ? "Some passes just sold out. Review the category counts and try again."
            : "Ticket availability is temporarily unavailable. Please retry shortly."),
        }, holdResponse.status === 409 ? 409 : 503);
      }
    } catch {
      return adminJsonResponse({ error: "Ticket availability is temporarily unavailable. Please retry shortly." }, 503);
    }

    try {
      await env.DB.batch([
        categoryUpdate,
        assertPreviousWrite(
          env.DB,
          categoryEntries.length,
          zeroTrustEmail || "pos_station",
          "POS_INVENTORY_RESERVED",
          orderId,
          { requestHash },
        ),
        orderInsert,
        ...ticketInsertStmts,
        ...prepareOrderItems(
          env.DB,
          orderId,
          Array.from(countsPerCategory, ([categoryId, quantity]) => ({
            categoryId,
            quantity,
            unitPrice: prices.get(categoryId)!,
          })),
        ),
        prepareOutboxTask(env.DB, posTask),
      ]);
    } catch (error) {
      ctx.waitUntil(releaseInventoryCategoryHold(env.EVENT_INVENTORY, secretKey, inventoryOwner, refCode)
        .catch(() => console.warn("[POS_CATEGORY_HOLD_RELEASE_PENDING]")));
      const replay = await replayIssuance();
      if (replay) return replay;
      if (!isAtomicWriteConflict(error)) throw error;
      return adminJsonResponse(
        { error: "Some tickets are no longer available. Please review the category counts." },
        409,
      );
    }

    ctx.waitUntil(releaseInventoryCategoryHold(env.EVENT_INVENTORY, secretKey, inventoryOwner, refCode)
      .catch(() => console.warn("[POS_CATEGORY_HOLD_RELEASE_PENDING]")));

    // The sale, inventory audit and outbox are already committed atomically.
    ctx.waitUntil((async () => {
      await env.DB.prepare(
        `
        INSERT INTO dr_sync_logs (event_type, order_id, payload, status, response_code, created_at)
        VALUES ('POS_DIGITAL_ISSUANCE', ?, ?, 'SUCCESS', 200, datetime('now'))
      `,
      )
        .bind(
          orderId,
          JSON.stringify({
            refCode,
            customerName: cleanName,
            customerPhone: cleanPhone,
            totalAmount,
            paymentMethod,
            operator: zeroTrustEmail || "pos_station",
            seats: seatLabels,
          }),
        )
        .run();
    })().catch(() => console.warn("[POS_DR_AUDIT_WRITE_FAILED]", { orderId })));

    ctx.waitUntil(
      dispatchBundledTask(env, ctx, posTask).catch((error) =>
        console.error("[POS_OUTBOX_PUBLISH_PENDING]", error),
      ),
    );

    console.info(JSON.stringify({ event: "pos_sale_committed", service: "viramayak-ops", order_id: orderId, tickets: issuedTickets.length, payment_method: paymentMethod, amount: totalAmount }));
    return adminJsonResponse({
      success: true,
      inventorySyncPending: false,
      order: {
        id: orderId,
        referenceCode: refCode,
        attendeeName: cleanName,
        attendeePhone: cleanPhone,
        paymentMethod,
        totalAmount,
        seats: seatLabels,
        tickets: issuedTickets,
      },
    });
  }

  return null;
}
