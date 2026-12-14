// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK 2026 - Edge Backbone Worker (Storefront Core)
 * Routes storefront booking, seat coordination, receipt uploads and gate APIs.
 * D1 owns orders and tickets; EventInventoryDO coordinates physical-seat leases.
 * Connects viramayak.live, ticket.viramayak.live, D1 (viramayak-db), and R2 (viramayak-slips).
 * POS and Admin Cockpit operations are routed to viramayak-ops.
 */

import { syncTransactionToGoogleForm } from "./lib/cloudflare";
import { HttpError } from "./lib/validation";
import { handleStorefrontRoutes } from "./routes/storefront";
import { handleGateRoutes } from "./routes/gate";
import { handleSeatsRoutes } from "./routes/seats";
import { logRequestOutcome, reportErrorToHoneybadger, buildEdgeContext } from "./lib/honeybadger";
import type { TelegramNotificationEnv } from "./lib/telegram";
import { WorkerEntrypoint } from "cloudflare:workers";
import { createInventoryDoRequest } from "./lib/inventory-do-auth";

export { EventInventoryDO } from "./durable-objects/event-inventory-do";

// Cloudflare Workers nodejs_compat runtime globals
declare const Buffer: {
  from(
    data: Uint8Array | ArrayBuffer | string,
    encoding?: string,
  ): {
    toString(encoding?: string): string;
  };
};

export interface Env extends TelegramNotificationEnv {
  DB: D1Database;
  BUCKET: R2Bucket;
  RESEND_API_KEY?: string;
  GEMINI_API_KEY?: string;
  CLERK_JWT_ISSUER?: string;
  CLERK_JWT_AUDIENCE?: string;
  CLERK_JWT_ALLOWED_PARTIES?: string;
  TICKET_HMAC_SECRET?: string;
  TURNSTILE_SECRET?: string;
  TURNSTILE_HOSTNAMES?: string;
  VERIFIER_PIN?: string;
  POS_PIN?: string;
  GATE_SYNC_PIN?: string;
  GATE_PIN?: string;
  GATE_PIN_1?: string;
  GATE_PIN_2?: string;
  GATE_PIN_3?: string;
  GATE_PIN_4?: string;
  VERIFIER_EMAILS?: string;
  GOOGLE_FORM_URL?: string;
  GOOGLE_FORM_HMAC_SECRET?: string;
  GOOGLE_FORM_FIELD_MAP?: string;
  GOOGLE_FORM_PAYLOAD_ENTRY?: string;
  CLERK_SECRET_KEY?: string;
  HONEYBADGER_API_KEY?: string;
  HONEYBADGER_CHECKIN_ID?: string;
  HONEYBADGER_ENVIRONMENT?: string;
  EVENT_INVENTORY?: DurableObjectNamespace;
  TASK_QUEUE?: any;
}

// Bound Workers can read live availability without exposing a new public route.
export class SummaryInventory extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "GET" || new URL(request.url).pathname !== "/categories")
      return new Response(null, { status: 404 });
    const { EVENT_INVENTORY, TICKET_HMAC_SECRET } = this.env;
    if (!EVENT_INVENTORY || !TICKET_HMAC_SECRET) return new Response(null, { status: 503 });
    const stub = EVENT_INVENTORY.get(EVENT_INVENTORY.idFromName("viramayak-2026"));
    return stub.fetch(await createInventoryDoRequest("/category-availability", {}, TICKET_HMAC_SECRET));
  }
}

const ALLOWED_ORIGINS = [
  "http://localhost:4321",
  "http://localhost:3000",
  "https://viramayak.live",
  "https://www.viramayak.live",
  "https://payment.viramayak.live",
  "https://pos.viramayak.live",
  "https://ticket.viramayak.live",
];

function getCorsHeaders(req?: Request): Record<string, string> {
  const origin = req?.headers.get("origin") || "";
  let requestOrigin = "";
  try {
    if (req?.url) requestOrigin = new URL(req.url).origin;
  } catch {}

  let corsOrigin = "https://viramayak.live";
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    corsOrigin = origin;
  } else if (requestOrigin && ALLOWED_ORIGINS.includes(requestOrigin)) {
    corsOrigin = requestOrigin;
  }

  return {
    "Access-Control-Allow-Origin": corsOrigin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, Cache-Control, Pragma, x-station-pin, x-verifier-pin, x-pos-pin, x-gate-pin, cf-access-authenticated-user-email",
    "Access-Control-Allow-Credentials": "true",
    Vary: "Origin",
  };
}

// In-memory sliding window rate limiter per edge isolate (zero KV writes, zero quota limits)
const ipRateLimits = new Map<string, { count: number; resetAt: number }>();

function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
  req?: Request,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store",
      "CDN-Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      ...getCorsHeaders(req),
      ...extraHeaders,
    },
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // 1. CORS Preflight
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...getCorsHeaders(request),
          "Access-Control-Max-Age": "600",
          "Cache-Control": "no-store",
          "CDN-Cache-Control": "no-store",
        },
      });
    }

    const startedAt = Date.now();
    try {
      const response = await this.handleFetch(request, env, ctx, url);
      logRequestOutcome(request, response.status, startedAt, "viramayak-backbone", env.HONEYBADGER_ENVIRONMENT || "production");
      return response;
    } catch (err: any) {
      logRequestOutcome(request, err instanceof HttpError ? err.status : 500, startedAt, "viramayak-backbone", env.HONEYBADGER_ENVIRONMENT || "production");
      if (err instanceof HttpError) {
        return jsonResponse(
          {
            success: false,
            error: err.message,
            code: err.code,
            details: err.details,
          },
          err.status,
          {},
          request,
        );
      }

      console.error("[CRITICAL EDGE WORKER UNHANDLED EXCEPTION]", err);
      // Non-blocking Honeybadger Error Reporting with rich edge metadata
      reportErrorToHoneybadger(
        err,
        env.HONEYBADGER_API_KEY,
        ctx,
        buildEdgeContext(request, {
          pathname: url.pathname,
          status: 500,
        }),
        env.HONEYBADGER_ENVIRONMENT || "production",
      );

      // Non-blocking DR error log
      try {
        syncTransactionToGoogleForm(env, ctx, {
          eventType: "ORDER_RESERVATION_FAILED",
          orderId: "UNHANDLED_EXCEPTION",
          referenceCode: "ERROR",
          attendeeName: "System Exception",
          attendeePhone: "N/A",
          passDetails: `${request.method} ${url.pathname}`,
          totalAmount: 0,
          decisionNotes: `Edge Exception: ${err?.message || "Unknown error"}`,
        });
      } catch {}

      return jsonResponse(
        {
          success: false,
          error: "An unexpected error occurred while processing your request. Please try again.",
          code: "INTERNAL_ERROR",
        },
        500,
        {},
        request,
      );
    }
  },

  async handleFetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
    url: URL,
  ): Promise<Response> {
    // 2. Health & Diagnostics Check
    if (url.pathname === "/health" || url.pathname === "/api/health") {
      let dbStatus = "unreachable";
      try {
        if (env.DB) {
          await env.DB.prepare("SELECT 1").first();
          dbStatus = "connected";
        }
      } catch {
        dbStatus = "error";
      }

      const r2Status = env.BUCKET ? "bound" : "unbound";
      const healthy = dbStatus === "connected" && r2Status === "bound";

      return jsonResponse(
        {
          status: healthy ? "healthy" : "degraded",
          service: "viramayak-backbone",
          version: "1.0.0",
          environment: "production",
          edgeColo: (request as any).cf?.colo || "UNKNOWN",
          d1: dbStatus,
          r2: r2Status,
          hostname: url.hostname,
          timestamp: new Date().toISOString(),
        },
        healthy ? 200 : 503,
        { "Cache-Control": "no-store" },
        request,
      );
    }

    // 3. Edge Rate Limiter (In-Memory per IP - zero KV write costs)
    // Bypass rate limiting for static asset requests (e.g. .png, .jpg, .svg, .css, .js, .ico)
    const isStaticAsset = /\.(png|jpe?g|webp|gif|svg|ico|css|js|woff2?|ttf|eot)$/i.test(
      url.pathname,
    );
    const clientIp = request.headers.get("cf-connecting-ip") || "anonymous";
    const now = Date.now();
    if (!isStaticAsset) {
      const rateLimit = ipRateLimits.get(clientIp);
      if (rateLimit && now < rateLimit.resetAt) {
        if (rateLimit.count >= 200) {
          return jsonResponse(
            { error: "Too many requests. Please wait a minute and try again." },
            429,
            {},
            request,
          );
        }
        rateLimit.count++;
      } else {
        if (ipRateLimits.size > 2000) {
          for (const [ip, data] of ipRateLimits.entries()) {
            if (now >= data.resetAt) ipRateLimits.delete(ip);
          }
        }
        while (ipRateLimits.size >= 4096) {
          const oldestIp = ipRateLimits.keys().next().value;
          if (oldestIp === undefined) break;
          ipRateLimits.delete(oldestIp);
        }
        ipRateLimits.set(clientIp, { count: 1, resetAt: now + 60000 });
      }
    }

    // MIGRATED ROUTES: Admin / Cockpit & POS / Box Office (Handled by viramayak-ops)
    if (url.pathname.startsWith("/api/admin")) {
      const redirectUrl = `https://payment.viramayak.live${url.pathname}${url.search}`;
      return jsonResponse(
        {
          error: "Admin API has migrated to viramayak-ops",
          message: "Please direct admin API requests to payment.viramayak.live",
          service: "viramayak-ops",
          redirectUrl,
        },
        308,
        { Location: redirectUrl },
        request,
      );
    }

    if (
      url.hostname === "payment.viramayak.live" ||
      url.pathname === "/cockpit" ||
      url.pathname.startsWith("/cockpit/") ||
      url.pathname === "/admin" ||
      url.pathname.startsWith("/admin/")
    ) {
      return Response.redirect(`https://payment.viramayak.live${url.pathname}${url.search}`, 301);
    }

    if (url.pathname.startsWith("/api/pos") || url.pathname === "/api/pos") {
      const redirectUrl = `https://pos.viramayak.live${url.pathname}${url.search}`;
      return jsonResponse(
        {
          error: "POS API has migrated to viramayak-ops",
          message: "Please direct POS API requests to pos.viramayak.live",
          service: "viramayak-ops",
          redirectUrl,
        },
        308,
        { Location: redirectUrl },
        request,
      );
    }

    if (
      url.hostname === "pos.viramayak.live" ||
      url.pathname === "/pos" ||
      url.pathname.startsWith("/pos/")
    ) {
      return Response.redirect(`https://pos.viramayak.live${url.pathname}${url.search}`, 301);
    }

    // Phase 1 Security: Fail-close if critical secrets are missing
    if (!env.TICKET_HMAC_SECRET) {
      console.error("[SECURITY] TICKET_HMAC_SECRET not configured — refusing to process request");
      return jsonResponse(
        { error: "This service is unavailable. Contact event support." },
        500,
        {},
        request,
      );
    }

    // MODULAR ROUTE DISPATCHERS (Storefront Core)

    const seatsResponse = await handleSeatsRoutes({
      request,
      env,
      ctx,
      url,
      CORS_HEADERS: getCorsHeaders(request),
      jsonResponse: (data, status = 200, extra = {}) => jsonResponse(data, status, extra, request),
    });
    if (seatsResponse) return seatsResponse;

    const storefrontResponse = await handleStorefrontRoutes({
      request,
      env,
      ctx,
      url,
      CORS_HEADERS: getCorsHeaders(request),
      jsonResponse: (data, status = 200, extra = {}) => jsonResponse(data, status, extra, request),
    });
    if (storefrontResponse) return storefrontResponse;

    const gateResponse = await handleGateRoutes({
      request,
      env,
      ctx,
      url,
      jsonResponse: (data, status = 200, extra = {}) => jsonResponse(data, status, extra, request),
    });
    if (gateResponse) return gateResponse;

    // PROXY TO PAGES FOR STATIC ASSETS & STOREFRONT PAGES
    // (If viramayak.live/*, ticket.viramayak.live/*, or any non-API route, proxy to Pages)
    try {
      const pagesUrl = new URL(request.url);
      pagesUrl.hostname = "viramayak-live.pages.dev";
      pagesUrl.protocol = "https:";
      pagesUrl.port = "";

      // On ticket.viramayak.live, map root "/" to "/tickets"
      if (url.hostname === "ticket.viramayak.live") {
        if (pagesUrl.pathname === "/" || pagesUrl.pathname === "") {
          pagesUrl.pathname = "/tickets";
        }
      }

      const pagesResponse = await fetch(new Request(pagesUrl.toString(), request), {
        signal: AbortSignal.timeout(15000),
      });

      // Re-create response with edge security headers
      const newHeaders = new Headers(pagesResponse.headers);
      newHeaders.set("X-Frame-Options", "DENY");
      newHeaders.set("X-Content-Type-Options", "nosniff");
      newHeaders.set("Referrer-Policy", "strict-origin-when-cross-origin");
      newHeaders.set("X-Edge-Backbone", "viramayak-backbone-v1");

      return new Response(pagesResponse.body, {
        status: pagesResponse.status,
        statusText: pagesResponse.statusText,
        headers: newHeaders,
      });
    } catch (err: any) {
      console.error("[Origin Gateway] Pages request failed:", err?.message || err);
      return jsonResponse({ error: "Could not connect. Please try again." }, 502, {}, request);
    }
  },

  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    // Scheduled background cron tasks have migrated to viramayak-ops.
    // Safe no-op handler ensures zero unhandled ScheduledEvent exceptions.
  },
};
