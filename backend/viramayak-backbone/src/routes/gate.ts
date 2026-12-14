// SPDX-License-Identifier: MPL-2.0
import { reportRequestError } from "../lib/honeybadger";
/**
 * VIRAMAYAK 2026 - Gate Ticket Scanner & QR Validation Route Module
 * Handles GET & POST /api/gate/query for attendance scanning.
 */

import { authenticateGate } from "../lib/gate-auth";
import { constantTimeStringEqual } from "../lib/crypto";
import { verifyTicketQrSignature } from "../engines/qr-engine";
import { parseJsonLimited } from "../lib/validation";
import { gateRegistryPage } from "../lib/gate-registry";

export interface GateRouteContext {
  request: Request;
  env: any;
  ctx: ExecutionContext;
  url: URL;
  jsonResponse: (data: unknown, status?: number, extraHeaders?: Record<string, string>) => Response;
}

export async function handleGateRoutes(context: GateRouteContext): Promise<Response | null> {
  const { request, env, ctx, url, jsonResponse } = context;
  let gateId: string | null = null;
  if (["/api/gate/query", "/api/gate/sync", "/api/gate/batch-sync", "/api/gate/session"].includes(url.pathname)) {
    const auth = await authenticateGate(request, env, request.method === "GET", ctx);
    const { status } = auth;
    if (status !== 200)
      return jsonResponse(
        {
          error:
            status === 429
              ? "Too many failed station PIN attempts. Retry in 15 minutes."
              : status === 503
                ? "Gate authentication is temporarily unavailable."
                : "A valid dedicated gate station PIN is required.",
        },
        status,
        status === 429 ? { "Retry-After": "900" } : {},
      );
    gateId = auth.gateId;
    if (gateId && request.headers.get("X-Gate-Client") !== "scoped-v1") {
      return jsonResponse({ error: "Update GatePass to version 1.9 to use an assigned gate PIN." }, 426);
    }
  }

  // Authenticate the scanner before revealing local admission data. No ticket is read or admitted.
  if (url.pathname === "/api/gate/session" && request.method === "POST") {
    return jsonResponse({ authenticated: true, gateId }, 200, {
      "Cache-Control": "private, no-store",
      ...(gateId ? { "X-Gate-Id": gateId } : {}),
    });
  }

  // SIMPLE GATE QUERY & SCAN ENDPOINT (For Android App)
  // Station authentication is required. POST may mark a ticket checked in.
  if (
    url.pathname === "/api/gate/query" &&
    (request.method === "POST" || request.method === "GET")
  ) {
    if (!env.DB) {
      return jsonResponse(
        { error: "Ticket checking is temporarily unavailable. Please try again." },
        500,
      );
    }

    function parseGateQrInput(raw: string): {
      ticketId?: string;
      ticketToken?: string;
      signature?: string;
      hasSignature: boolean;
    } {
      raw = (raw || "").trim();
      if (!raw) return { hasSignature: false };

      // 1. JSON QR Payload format: {"id":"...","t":"...","s":"..."}
      if (raw.startsWith("{")) {
        try {
          const parsed = JSON.parse(raw);
          const s =
            parsed.s !== undefined
              ? parsed.s
              : parsed.sig !== undefined
                ? parsed.sig
                : parsed.signature;
          return {
            ticketId: (parsed.id || parsed.ticketId || "").trim() || undefined,
            ticketToken: (parsed.t || parsed.token || parsed.ticketToken || "").trim() || undefined,
            signature: typeof s === "string" ? s.trim() : s ? String(s).trim() : "",
            hasSignature: s !== undefined,
          };
        } catch {
          return { hasSignature: false };
        }
      }

      // 2. URL format: https://payment.viramayak.live/verify?id=...&t=...&s=...
      if (raw.startsWith("http://") || raw.startsWith("https://") || raw.includes("?")) {
        try {
          const parsedUrl = new URL(raw, url.origin);
          const s =
            parsedUrl.searchParams.get("s") ??
            parsedUrl.searchParams.get("sig") ??
            parsedUrl.searchParams.get("signature");
          return {
            ticketId:
              (
                parsedUrl.searchParams.get("id") ||
                parsedUrl.searchParams.get("ticketId") ||
                ""
              ).trim() || undefined,
            ticketToken:
              (
                parsedUrl.searchParams.get("t") ||
                parsedUrl.searchParams.get("token") ||
                parsedUrl.searchParams.get("ticketToken") ||
                ""
              ).trim() || undefined,
            signature: s !== null ? s.trim() : "",
            hasSignature: s !== null,
          };
        } catch {
          // ignore
        }
      }

      // 3. Raw Ticket Token string: "v1_tk_..."
      if (raw.startsWith("v1_tk_")) {
        return { ticketToken: raw, hasSignature: false };
      }

      // 4. Ticket ID string: "tkt_..." or raw alphanumeric
      return { ticketId: raw, hasSignature: false };
    }

    let ticketId = "";
    let ticketToken = "";
    let signature = "";
    let hasSignature = false;
    let gate = "Gate 1";
    let action = "check_in"; // "check_in" (default) or "query" (inspect only)

    if (request.method === "GET") {
      ticketId = (url.searchParams.get("id") || "").trim();
      ticketToken = (url.searchParams.get("token") || "").trim();
      signature = (
        url.searchParams.get("sig") ||
        url.searchParams.get("s") ||
        url.searchParams.get("signature") ||
        ""
      ).trim();
      hasSignature = Boolean(
        url.searchParams.has("sig") ||
        url.searchParams.has("s") ||
        url.searchParams.has("signature"),
      );
      gate = (url.searchParams.get("gate") || "Gate 1").trim();
      action = "query"; // GET must never change admission state.

      const qrParam = url.searchParams.get("qr");
      if (qrParam) {
        const parsed = parseGateQrInput(qrParam);
        ticketId = parsed.ticketId || ticketId;
        ticketToken = parsed.ticketToken || ticketToken;
        if (parsed.hasSignature) {
          signature = parsed.signature || "";
          hasSignature = true;
        }
      }
    } else {
      let body: any;
      try {
        body = await parseJsonLimited(request, 16 * 1024);
      } catch (error: any) {
        return jsonResponse(
          { error: error?.message || "Invalid JSON body." },
          error?.status || 400,
        );
      }
      if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        [
          "gate",
          "action",
          "id",
          "ticketId",
          "token",
          "ticketToken",
          "sig",
          "signature",
          "s",
          "qr",
        ].some((key) => body[key] !== undefined && typeof body[key] !== "string")
      ) {
        return jsonResponse({ error: "Please enter valid ticket details." }, 400);
      }
      gate = (body.gate || "Gate 1").trim();
      action = (body.action || "check_in").trim();
      ticketId = (body.id || body.ticketId || "").trim();
      ticketToken = (body.token || body.ticketToken || "").trim();
      signature = (body.sig || body.signature || body.s || "").trim();
      hasSignature = Boolean(
        body.sig !== undefined || body.signature !== undefined || body.s !== undefined,
      );

      // If raw QR code string is passed
      if (body.qr) {
        const parsed = parseGateQrInput(String(body.qr));
        ticketId = parsed.ticketId || ticketId;
        ticketToken = parsed.ticketToken || ticketToken;
        if (parsed.hasSignature) {
          signature = parsed.signature || "";
          hasSignature = true;
        }
      }
    }

    if (action !== "query" && action !== "check_in") {
      return jsonResponse({ error: "Please choose a valid ticket-checking action." }, 400);
    }

    const legacyGate =
      gate
        .replace(/[^a-zA-Z0-9 _.-]/g, "")
        .trim()
        .slice(0, 64) || "Gate 1";
    const sanitizedGate = gateId ?? (/^gate-[1-4]$/.test(legacyGate) ? "Gate 1" : legacyGate);

    if (!ticketId && !ticketToken) {
      return jsonResponse(
        {
          found: false,
          error: "Missing ticket id or token. Pass 'id', 'token', or 'qr'.",
        },
        400,
      );
    }

    // 1. Query ticket from D1 (including seat_number)
    const queryStmt = ticketId
      ? env.DB.prepare(
          `
            SELECT
              t.id, t.order_id, t.category_id, t.attendee_name, t.ticket_token, t.hmac_signature,
              t.is_used, t.used_at, t.checked_in_by, t.seat_number,
              o.reference_code, o.status as order_status,
              c.name as category_name
            FROM issued_tickets t
            LEFT JOIN orders o ON t.order_id = o.id
            LEFT JOIN ticket_categories c ON t.category_id = c.id
            WHERE t.id = ?
          `,
        ).bind(ticketId)
      : env.DB.prepare(
          `
            SELECT
              t.id, t.order_id, t.category_id, t.attendee_name, t.ticket_token, t.hmac_signature,
              t.is_used, t.used_at, t.checked_in_by, t.seat_number,
              o.reference_code, o.status as order_status,
              c.name as category_name
            FROM issued_tickets t
            LEFT JOIN orders o ON t.order_id = o.id
            LEFT JOIN ticket_categories c ON t.category_id = c.id
            WHERE t.ticket_token = ?
          `,
        ).bind(ticketToken);

    const ticket: any = await queryStmt.first();

    if (!ticket) {
      return jsonResponse(
        {
          found: false,
          status: "NOT_FOUND",
          notice: "Ticket not found in the official system.",
        },
        404,
      );
    }

    // Token consistency check: if both ticketId and ticketToken are present, they must match
    if (ticketToken && ticket.ticket_token && ticketToken !== ticket.ticket_token) {
      return jsonResponse(
        {
          found: true,
          status: "TAMPERED_OR_FORGED_TICKET",
          ticket_id: ticket.id,
          notice: "Cryptographic security token verification failed.",
          alternatives: [
            "Refer to the event help desk for attendee verification.",
            "Direct attendee to Event Help Desk",
          ],
        },
        403,
      );
    }

    // Verify the ticket signature before allowing gate admission.
    // Missing signing configuration must fail closed.
    if (!signature && !hasSignature) {
      return jsonResponse(
        {
          found: false,
          status: "UNSIGNED_REQUEST_REJECTED",
          notice: "Unsigned admission request rejected.",
        },
        403,
      );
    }

    {
      const secretKey = env.TICKET_HMAC_SECRET;
      if (!secretKey) {
        console.error("[Gate] TICKET_HMAC_SECRET is not configured.");
        return jsonResponse(
          { error: "Ticket checking is unavailable. Contact event support." },
          500,
        );
      }
      const signatureResult = signature
        ? await verifyTicketQrSignature(
            {
              ticketId: ticket.id,
              orderId: ticket.order_id,
              categoryId: ticket.category_id,
              attendeeName: ticket.attendee_name || "",
            },
            signature,
            secretKey,
          )
        : { valid: false };
      const matchesStoredHmac = Boolean(
        signature &&
        ticket.hmac_signature &&
        constantTimeStringEqual(signature.toLowerCase(), ticket.hmac_signature.toLowerCase()),
      );
      const isValid = signatureResult.valid || matchesStoredHmac;

      if (!isValid) {
        return jsonResponse(
          {
            found: true,
            status: "TAMPERED_OR_FORGED_TICKET",
            ticket_id: ticket.id,
            notice: "Pass Verification Failed. Cryptographic signature invalid or tampered.",
            alternatives: [
              "Refer to the event help desk for attendee verification.",
              "Direct attendee to Event Help Desk",
            ],
          },
          403,
        );
      }
    }

    // 1b. Verify parent order status is APPROVED (block revoked/cancelled orders)
    if (ticket.order_status !== "APPROVED") {
      return jsonResponse(
        {
          found: true,
          status: "REVOKED_OR_PENDING",
          ticket_id: ticket.id,
          reference_code: ticket.reference_code,
          attendee_name: ticket.attendee_name || "Guest",
          notice: `This pass belongs to an order with status '${ticket.order_status}'. Admission denied.`,
          alternatives: [
            "Verify booking status with the attendee",
            "Direct attendee to Event Help Desk",
          ],
        },
        403,
      );
    }

    // 2. If already scanned before -> return notice and alternative options
    if (ticket.is_used === 1 || ticket.is_used === true) {
      return jsonResponse(
        {
          found: true,
          already_checked_in: true,
          status: "ALREADY_CHECKED_IN",
          ticket_id: ticket.id,
          reference_code: ticket.reference_code,
          attendee_name: ticket.attendee_name || "Guest",
          category_name: ticket.category_name,
          category_id: ticket.category_id,
          used_at: ticket.used_at,
          checked_in_by: ticket.checked_in_by || "Gate",
          notice: "This pass was already scanned and admitted.",
          alternatives: [
            "Refer to the event help desk for attendee verification.",
            "Check for duplicate pass sharing or screenshot fraud",
            "Direct attendee to Event Help Desk",
          ],
        },
        200,
      );
    }

    // 3. If not scanned before:
    if (action === "query") {
      // Inspect only: return details without marking used
      return jsonResponse(
        {
          found: true,
          already_checked_in: false,
          status: "READY_FOR_CHECKIN",
          ticket_id: ticket.id,
          reference_code: ticket.reference_code,
          attendee_name: ticket.attendee_name || "Guest",
          category_name: ticket.category_name,
          category_id: ticket.category_id,
          seat_number: ticket.seat_number || null,
          notice: "Pass is valid and unused. Ready to admit.",
          is_vip: ticket.category_id === "cat_vip",
        },
        200,
      );
    }

    // 4. Mark checked in atomically with unified timestamp
    const nowIso = new Date().toISOString();
    const updateRes = await env.DB.prepare(
      `
        UPDATE issued_tickets
        SET is_used = 1,
            used_at = ?,
            checked_in_by = ?
        WHERE id = ? AND is_used = 0
          AND EXISTS (SELECT 1 FROM orders WHERE id = issued_tickets.order_id AND status = 'APPROVED')
      `,
    )
      .bind(nowIso, sanitizedGate, ticket.id)
      .run();

    const changes = (updateRes as any)?.meta?.changes || 0;

    if (changes === 1) {
      return jsonResponse(
        {
          found: true,
          already_checked_in: false,
          checked_in: true,
          status: "CHECKED_IN",
          ticket_id: ticket.id,
          reference_code: ticket.reference_code,
          attendee_name: ticket.attendee_name || "Guest",
          category_name: ticket.category_name,
          category_id: ticket.category_id,
          seat_number: ticket.seat_number || null,
          admitted_at: nowIso,
          used_at: nowIso,
          gate: sanitizedGate,
          notice: "Checked in successfully. Admit attendee.",
          is_vip: ticket.category_id === "cat_vip",
        },
        200,
      );
    }

    // Concurrency race: another scanner marked it a millisecond ago
    const recheck: any = await env.DB.prepare(
      "SELECT used_at, checked_in_by, seat_number FROM issued_tickets WHERE id = ?",
    )
      .bind(ticket.id)
      .first();

    return jsonResponse(
      {
        found: true,
        already_checked_in: true,
        status: "ALREADY_CHECKED_IN",
        ticket_id: ticket.id,
        reference_code: ticket.reference_code,
        attendee_name: ticket.attendee_name || "Guest",
        category_name: ticket.category_name,
        category_id: ticket.category_id,
        seat_number: recheck?.seat_number || ticket.seat_number || null,
        used_at: recheck?.used_at,
        checked_in_by: recheck?.checked_in_by || sanitizedGate,
        notice: "This pass was already scanned and admitted.",
        alternatives: [
          "Refer to the event help desk for attendee verification.",
          "Check for duplicate pass sharing or screenshot fraud",
          "Direct attendee to Event Help Desk",
        ],
      },
      200,
    );
  }

  // GATE OFFLINE SYNC & RECONCILIATION APIS (For Android Gate App)
  // GET /api/gate/sync - Offline ticket database download
  if (url.pathname === "/api/gate/sync" && request.method === "GET") {
    if (!env.DB) {
      return jsonResponse(
        { error: "Ticket checking is temporarily unavailable. Please try again." },
        500,
      );
    }

    try {
      if (url.searchParams.get("format") === "v2") {
        if (!env.BUCKET) return jsonResponse({ error: "Registry storage unavailable." }, 503);
        const result = await gateRegistryPage(env.DB, env.BUCKET, url);
        return jsonResponse(result.body, result.status, { "Cache-Control": "private, no-store" });
      }
      const { results } = await env.DB.prepare(
        `
          SELECT
            t.id, t.ticket_token, t.hmac_signature, t.is_used, t.used_at, t.checked_in_by,
            t.attendee_name, t.category_id, t.seat_number,
            o.reference_code as order_ref, o.attendee_name as order_attendee_name,
            c.name as category_name
          FROM issued_tickets t
          LEFT JOIN orders o ON t.order_id = o.id
          LEFT JOIN ticket_categories c ON t.category_id = c.id
          WHERE o.status = 'APPROVED'
          ORDER BY t.created_at DESC
        `,
      ).all();

      const tickets = ((results || []) as any[]).map((t: any) => {
        const ref = t.order_ref || t.id;
        const qrPayload = JSON.stringify({
          id: t.id,
          t: t.ticket_token,
          s: t.hmac_signature,
          o: ref,
        });

        return {
          ticketId: t.id,
          token: t.ticket_token,
          qrPayload,
          attendeeName: t.attendee_name || t.order_attendee_name || "Guest",
          ticketCategory: t.category_id || "cat_gen",
          seatNumber: t.seat_number || null,
          referenceCode: ref,
          isScanned: Boolean(t.is_used),
          scannedAt: t.used_at || null,
          scannedGate: t.checked_in_by || null,
          isPendingSync: false,
        };
      });

      return jsonResponse(tickets, 200);
    } catch (syncErr: any) {
      console.error("[Gate Sync Error]", syncErr);
      reportRequestError(syncErr, env, ctx, request, "gate_registry_download");
      return jsonResponse({ error: "Could not download the ticket list. Please try again." }, 500);
    }
  }

  // POST /api/gate/batch-sync - Offline gate admissions reconciliation
  if (url.pathname === "/api/gate/batch-sync" && request.method === "POST") {
    if (!env.DB) {
      return jsonResponse(
        { error: "Ticket checking is temporarily unavailable. Please try again." },
        500,
      );
    }

    let payload: any = null;
    try {
      payload = await parseJsonLimited(request, 256 * 1024);
    } catch (error: any) {
      return jsonResponse({ error: error?.message || "Invalid JSON body" }, error?.status || 400);
    }

    const ticketsList = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.tickets)
        ? payload.tickets
        : [];
    if (ticketsList.length === 0) {
      return jsonResponse(
        {
          status: "SUCCESS",
          synced_count: 0,
          synced_ticket_ids: [],
          message: "No tickets to reconcile.",
        },
        200,
      );
    }

    if (ticketsList.length > 100) {
      return jsonResponse({ error: "Batch limit is 100 tickets." }, 400);
    }
    if (!env.TICKET_HMAC_SECRET) {
      return jsonResponse({ error: "Ticket checking is unavailable. Contact event support." }, 503);
    }

    const syncedTicketIds: string[] = [];
    const conflicts: Array<{ ticket_id: string; reason: string }> = [];
    const seenIds = new Set<string>();
    const candidates: Array<{ item: any; ticketId: string; token: string; signature: string }> = [];
    for (const item of ticketsList) {
      if (!item || item.isScanned !== true || typeof item.qrPayload !== "string") continue;
      let proof: any;
      try {
        proof = JSON.parse(item.qrPayload);
      } catch {
        continue;
      }
      const ticketId = typeof proof?.id === "string" ? proof.id : "";
      const token = typeof proof?.t === "string" ? proof.t : "";
      const signature = typeof proof?.s === "string" ? proof.s : "";
      if (!ticketId || !token || !signature || seenIds.has(ticketId)) continue;

      candidates.push({ item, ticketId, token, signature });
    }
    const ticketIds = [...new Set(candidates.map((candidate) => candidate.ticketId))];
    const ticketMap = new Map<string, any>();
    if (ticketIds.length) {
      const ticketPlaceholders = ticketIds.map(() => "?").join(",");
      const { results } = await env.DB.prepare(
        `SELECT t.id, t.order_id, t.category_id, t.attendee_name, t.ticket_token, t.hmac_signature,
                t.is_used, t.used_at, t.checked_in_by, o.status AS order_status
         FROM issued_tickets t JOIN orders o ON o.id = t.order_id
         WHERE t.id IN (${ticketPlaceholders})`,
      )
        .bind(...ticketIds)
        .all();
      for (const ticket of results || []) ticketMap.set(ticket.id, ticket);
    }
    const updates: D1PreparedStatement[] = [];
    const updateIds: string[] = [];
    for (const { item, ticketId, token, signature } of candidates) {
      if (seenIds.has(ticketId)) continue;
      const ticket = ticketMap.get(ticketId);
      if (!ticket || ticket.ticket_token !== token || ticket.order_status !== "APPROVED") {
        conflicts.push({ ticket_id: ticketId, reason: "REVOKED_OR_MISSING" });
        continue;
      }
      const signatureResult = await verifyTicketQrSignature(
        {
          ticketId: ticket.id,
          orderId: ticket.order_id,
          categoryId: ticket.category_id,
          attendeeName: ticket.attendee_name || "",
        },
        signature,
        env.TICKET_HMAC_SECRET,
      );
      const matchesStoredHmac = Boolean(
        signature &&
        ticket.hmac_signature &&
        constantTimeStringEqual(signature.toLowerCase(), ticket.hmac_signature.toLowerCase()),
      );
      if (!signatureResult.valid && !matchesStoredHmac) continue;
      seenIds.add(ticketId);

      if (gateId && item.scannedGate !== gateId) {
        conflicts.push({ ticket_id: ticketId, reason: "GATE_MISMATCH" });
        continue;
      }
      const legacyGate =
        typeof item.scannedGate === "string"
          ? item.scannedGate
              .replace(/[^a-zA-Z0-9 _.-]/g, "")
              .trim()
              .slice(0, 64) || "Gate 1"
          : "Gate 1";
      const effectiveGate = gateId ?? (/^gate-[1-4]$/.test(legacyGate) ? "Gate 1" : legacyGate);
      const effectiveTime =
        typeof item.scannedAt === "string" && !Number.isNaN(Date.parse(item.scannedAt))
          ? new Date(item.scannedAt).toISOString()
          : new Date().toISOString();
      if (ticket.is_used) {
        if (
          ticket.checked_in_by === effectiveGate &&
          ticket.used_at &&
          Date.parse(ticket.used_at) === Date.parse(effectiveTime)
        ) {
          syncedTicketIds.push(ticket.id); // Retry of an admission already applied.
        } else {
          conflicts.push({ ticket_id: ticket.id, reason: "ADMITTED_ELSEWHERE" });
        }
        continue;
      }
      updates.push(
        env.DB.prepare(
          `UPDATE issued_tickets SET is_used = 1, used_at = ?, checked_in_by = ?
         WHERE id = ? AND is_used = 0
         AND EXISTS (SELECT 1 FROM orders WHERE id = issued_tickets.order_id AND status = 'APPROVED')`,
        ).bind(effectiveTime, effectiveGate, ticket.id),
      );
      updateIds.push(ticket.id);
    }
    if (updates.length) {
      const results = await env.DB.batch(updates);
      results.forEach((result: D1Result, index: number) => {
        if (result.meta?.changes === 1) syncedTicketIds.push(updateIds[index]);
        else conflicts.push({ ticket_id: updateIds[index], reason: "STATE_CHANGED_DURING_SYNC" });
      });
    }

    if (conflicts.length) {
      await env.DB.prepare(
        "INSERT INTO audit_logs(actor_clerk_id, action, target_order_id, details) VALUES (?, 'GATE_SYNC_CONFLICT', NULL, ?)",
      )
        .bind("gate_station", JSON.stringify({ conflicts }))
        .run();
    }
    return jsonResponse(
      {
        status: "SUCCESS",
        synced_count: syncedTicketIds.length,
        synced_ticket_ids: syncedTicketIds,
        conflicts,
        attempted_count: ticketsList.length,
        message: `Successfully reconciled ${syncedTicketIds.length} gate admission(s) out of ${ticketsList.length} submitted.`,
      },
      200,
    );
  }

  return null;
}
