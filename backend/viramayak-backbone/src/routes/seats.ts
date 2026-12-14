// SPDX-License-Identifier: MPL-2.0
import { reportRequestError } from "../lib/honeybadger";
/**
 * VIRAMAYAK 2026 - Auditorium Seat Reservation & Edge Caching Service
 * Serves cached layout and availability snapshots for display. Authenticated
 * hold/release requests bypass those caches and go to EventInventoryDO.
 * D1 order links and DO reconciliation govern reservation recovery.
 */

import { verifyClerkJwt } from "../lib/crypto";
import { issueSeatHoldToken, ownsSeatHold } from "../lib/seat-hold";
import { parseJsonLimited } from "../lib/validation";
import { cachedPublicResponse, PUBLIC_CACHE_POLICY } from "../lib/public-cache";

export interface SeatsRouteContext {
  request: Request;
  env: any;
  ctx: ExecutionContext;
  url: URL;
  CORS_HEADERS: Record<string, string>;
  jsonResponse: (data: unknown, status?: number, extraHeaders?: Record<string, string>) => Response;
}

export async function handleSeatsRoutes(context: SeatsRouteContext): Promise<Response | null> {
  const { request, env, ctx, url, jsonResponse } = context;

  // Public layout and sparse availability snapshots share bounded edge caching.
  // Holds, releases, and bookings below always query authoritative inventory.
  if (
    request.method === "GET" &&
    (url.pathname === "/api/stadium-base" || url.pathname === "/api/live-updates")
  ) {
    if (!env.EVENT_INVENTORY) {
      return jsonResponse(
        { error: "Seat availability is temporarily unavailable. Please try again." },
        503,
      );
    }
    const isLayout = url.pathname === "/api/stadium-base";
    const policy = isLayout ? PUBLIC_CACHE_POLICY.layout : PUBLIC_CACHE_POLICY.seats;
    return cachedPublicResponse(context, policy, async () => {
      try {
        const doId = env.EVENT_INVENTORY.idFromName("viramayak-2026");
        const stub = env.EVENT_INVENTORY.get(doId);
        const doRes = await stub.fetch(
          new Request(
            isLayout
              ? "https://event-inventory/stadium-base"
              : "https://event-inventory/live-updates",
          ),
        );
        if (doRes.ok) return jsonResponse(await doRes.json());
      } catch (error) {
        console.error(isLayout ? "[STADIUM_BASE_DO_ERROR]" : "[LIVE_UPDATES_DO_ERROR]", error);
      reportRequestError(error, env, ctx, request, "seat_snapshot");
      }
      return jsonResponse(
        {
          error: isLayout
            ? "Could not load the seating map. Please try again."
            : "Could not load seat availability. Please try again.",
        },
        503,
      );
    });
  }

  // 3. POST /api/seats/lock and /api/seats/hold — Transactional Write (Bypasses Cache)
  if (
    (url.pathname === "/api/seats/lock" || url.pathname === "/api/seats/hold") &&
    request.method === "POST"
  ) {
    const authHeader = request.headers.get("Authorization") || "";
    const clerkToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const identity = clerkToken ? await verifyClerkJwt(clerkToken, env) : null;
    if (!identity?.valid || !identity.userId) {
      return jsonResponse({ error: "Sign in to select and reserve seats." }, 401);
    }

    let body: any;
    try {
      body = await parseJsonLimited(request, 8 * 1024);
    } catch (error: any) {
      return jsonResponse(
        {
          error:
            error?.message || "We couldn't process your request. Please refresh and try again.",
        },
        error?.status || 400,
      );
    }
    if (!body || typeof body !== "object") {
      return jsonResponse(
        { error: "We couldn't process your request. Please refresh and try again." },
        400,
      );
    }

    const { seatIds, holdToken: clientToken } = body;
    if (!Array.isArray(seatIds) || seatIds.length === 0) {
      return jsonResponse({ error: "Missing or invalid seatIds array" }, 400);
    }
    if (
      seatIds.length > 10 ||
      seatIds.some((id: unknown) => typeof id !== "string" || !id.trim() || id.length > 64) ||
      new Set(seatIds).size !== seatIds.length
    ) {
      return jsonResponse({ error: "Maximum 10 seats allowed per booking reservation" }, 400);
    }

    if (!env.TICKET_HMAC_SECRET) {
      return jsonResponse({ error: "Seat reservation service unavailable" }, 503);
    }
    if (
      clientToken &&
      !(await ownsSeatHold(clientToken, identity.userId, env.TICKET_HMAC_SECRET))
    ) {
      return jsonResponse(
        {
          error: "Your seat reservation expired. Select the seats again.",
          code: "INVALID_HOLD_TOKEN",
        },
        409,
      );
    }
    const holdToken =
      clientToken || (await issueSeatHoldToken(identity.userId, env.TICKET_HMAC_SECRET));
    if (holdToken.length > 256) {
      return jsonResponse({ error: "Invalid hold token" }, 400);
    }

    if (!env.EVENT_INVENTORY) {
      return jsonResponse(
        { error: "Seat availability is temporarily unavailable. Please try again." },
        503,
      );
    }

    try {
      const doId = env.EVENT_INVENTORY.idFromName("viramayak-2026");
      const stub = env.EVENT_INVENTORY.get(doId);
      const doRes = await stub.fetch(
        new Request("https://event-inventory/lock", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ seatIds, holdToken, durationMinutes: 15 }),
        }),
      );
      const data = await doRes.json();
      return jsonResponse(data, doRes.status);
    } catch (doErr) {
      console.error("[SEATS_DO_LOCK_ERROR]", doErr);
      reportRequestError(doErr, env, ctx, request, "seat_lock");
      return jsonResponse({ error: "Could not update your seats. Please try again." }, 503);
    }
  }

  // 4. POST /api/seats/release — Voluntary Release (Bypasses Cache)
  if (url.pathname === "/api/seats/release" && request.method === "POST") {
    const auth = request.headers.get("Authorization") || "";
    const identity = auth.startsWith("Bearer ")
      ? await verifyClerkJwt(auth.slice(7).trim(), env)
      : null;
    if (!identity?.valid || !identity.userId) {
      return jsonResponse({ error: "Sign in to release your seats." }, 401);
    }
    let body: any;
    try {
      body = await parseJsonLimited(request, 8 * 1024);
    } catch (error: any) {
      return jsonResponse(
        {
          error:
            error?.message || "We couldn't process your request. Please refresh and try again.",
        },
        error?.status || 400,
      );
    }
    if (!body || typeof body !== "object") {
      return jsonResponse(
        { error: "We couldn't process your request. Please refresh and try again." },
        400,
      );
    }

    const { holdToken, seatIds } = body;
    if (!holdToken || typeof holdToken !== "string") {
      return jsonResponse({ error: "Missing required holdToken" }, 400);
    }
    if (!(await ownsSeatHold(holdToken, identity.userId, env.TICKET_HMAC_SECRET))) {
      return jsonResponse({ error: "This reservation does not belong to your session." }, 403);
    }
    if (
      holdToken.length > 256 ||
      (seatIds !== undefined &&
        (!Array.isArray(seatIds) ||
          seatIds.length > 10 ||
          seatIds.some((id: unknown) => typeof id !== "string" || !id.trim() || id.length > 64) ||
          new Set(seatIds).size !== seatIds.length))
    ) {
      return jsonResponse({ error: "Invalid seat release request" }, 400);
    }

    if (!env.EVENT_INVENTORY) {
      return jsonResponse(
        { error: "Seat availability is temporarily unavailable. Please try again." },
        503,
      );
    }

    try {
      const doId = env.EVENT_INVENTORY.idFromName("viramayak-2026");
      const stub = env.EVENT_INVENTORY.get(doId);
      const doRes = await stub.fetch(
        new Request("https://event-inventory/release", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ seatIds, holdToken }),
        }),
      );
      const data = await doRes.json();
      return jsonResponse(data, doRes.status);
    } catch (doErr) {
      console.error("[SEATS_DO_RELEASE_ERROR]", doErr);
      reportRequestError(doErr, env, ctx, request, "seat_release");
      return jsonResponse({ error: "Could not update your seats. Please try again." }, 503);
    }
  }

  // 5. GET /api/seats/map — Backward-compatible combined map (Queries DO SQLite)
  if (url.pathname === "/api/seats/map" && request.method === "GET") {
    if (!env.EVENT_INVENTORY) {
      return jsonResponse(
        { error: "Seat availability is temporarily unavailable. Please try again.", seats: [] },
        503,
      );
    }

    try {
      const doId = env.EVENT_INVENTORY.idFromName("viramayak-2026");
      const stub = env.EVENT_INVENTORY.get(doId);
      const doRes = await stub.fetch(new Request(`https://event-inventory/map${url.search}`));
      const data = await doRes.json();
      return jsonResponse(data, doRes.status);
    } catch (doErr) {
      console.error("[SEATS_DO_MAP_ERROR]", doErr);
      reportRequestError(doErr, env, ctx, request, "seat_map");
      return jsonResponse(
        { error: "Could not load the seating map. Please try again.", seats: [] },
        503,
      );
    }
  }

  // 6. POST /api/seats/resync — Force Reconcile DO with central D1 ledger
  if (
    url.pathname === "/api/seats/resync" &&
    (request.method === "POST" || request.method === "GET")
  ) {
    if (!env.EVENT_INVENTORY) {
      return jsonResponse(
        { error: "Seat availability is temporarily unavailable. Please try again." },
        503,
      );
    }

    try {
      const doId = env.EVENT_INVENTORY.idFromName("viramayak-2026");
      const stub = env.EVENT_INVENTORY.get(doId);
      const doRes = await stub.fetch(
        new Request("https://event-inventory/resync-from-d1", { method: "POST" }),
      );
      const data = await doRes.json();
      return jsonResponse(data, doRes.status);
    } catch (err: any) {
      console.error("[SEATS_RESYNC_ERROR]", err);
      reportRequestError(err, env, ctx, request, "seat_resync");
      return jsonResponse({ error: "Could not refresh seat availability. Please try again." }, 500);
    }
  }

  return null;
}
