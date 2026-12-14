// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK 2026 - Operations & Staff Cloudflare Worker (viramayak-ops)
 * Dedicated edge service for Box Office POS, Verification Cockpit, Background Task Queue, and Cron Sweeper.
 * Routes: payment.viramayak.live/*, pos.viramayak.live/*, viramayak.live/pos, viramayak.live/cockpit
 */

import { renderCockpitHtml } from "./cockpit-html";
import { renderCockpitClientJs, COCKPIT_CLIENT_JS_VERSION } from "./cockpit-client-bundle";
import { renderCockpitCss, COCKPIT_CSS_VERSION } from "./cockpit-css-bundle";
import {
  renderPosClientJs,
  renderPosCss,
  renderPosHtml,
  POS_CLIENT_JS_VERSION,
  POS_CSS_VERSION,
} from "./pos-html";
import { maintenanceResponse } from "./maintenance-page";
import {
  renderSummaryHtml,
  renderSummaryCss,
  renderSummaryClientJs,
  SUMMARY_CLIENT_JS_VERSION,
  SUMMARY_CSS_VERSION,
} from "./summary-html";
import { handleReportRequest } from "./routes/summary";
import { staffAssetResponse } from "./lib/asset-cache";
import { constantTimeStringEqual, signStaffSession, verifyStaffSession } from "./lib/crypto";
import { syncTransactionToGoogleForm } from "./lib/cloudflare";
import { HttpError, parseJsonLimited } from "./lib/validation";
import { handleAdminRoutes } from "./routes/admin";
import { handlePosRoutes } from "./routes/pos";
import {
  logRequestOutcome, reportErrorToHoneybadger,
  buildEdgeContext,
  pingHoneybadgerCheckIn,
} from "./lib/honeybadger";
import { handleQueueBatch } from "./queue/consumer";
import { sweepExpiredOrders } from "./sweeper";
import { replayOutboxTasks } from "./lib/task-outbox";
import { verifiedStaffEmail } from "./lib/access-auth";

export { sweepExpiredOrders };

export interface Env {
  MAINTENANCE_MODE?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_COCKPIT_AUD?: string;
  ACCESS_POS_AUD?: string;
  DB: D1Database;
  BUCKET: R2Bucket;
  RESEND_API_KEY?: string;
  GEMINI_API_KEY?: string;
  CLERK_JWT_ISSUER?: string;
  CLERK_JWT_AUDIENCE?: string;
  CLERK_JWT_ALLOWED_PARTIES?: string;
  TICKET_HMAC_SECRET?: string;
  EVENT_INVENTORY?: DurableObjectNamespace;
  VERIFIER_PIN?: string;
  POS_PIN?: string;
  PORTAL_PIN?: string;
  PORTAL_SESSION_KEY?: string;
  PORTAL_STAFF_MAP?: string;
  INVENTORY?: { fetch(request: Request | string, init?: RequestInit): Promise<Response> };
  GOOGLE_FORM_URL?: string;
  GOOGLE_FORM_HMAC_SECRET?: string;
  GOOGLE_FORM_FIELD_MAP?: string;
  GOOGLE_FORM_PAYLOAD_ENTRY?: string;
  HONEYBADGER_API_KEY?: string;
  HONEYBADGER_CHECKIN_ID?: string;
  HONEYBADGER_ENVIRONMENT?: string;
  HONEYBADGER_REVISION?: string;
  TELEGRAM_NOTIFICATIONS_ENABLED?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  TASK_QUEUE?: any;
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

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "https://viramayak.live",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, cf-access-authenticated-user-email",
  "Access-Control-Allow-Credentials": "true",
  Vary: "Origin",
};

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
      "Content-Type, Authorization, cf-access-authenticated-user-email",
    "Access-Control-Allow-Credentials": "true",
    Vary: "Origin",
  };
}

function getAdminCorsHeaders(req?: Request): Record<string, string> {
  return getCorsHeaders(req);
}

// In-memory sliding window rate limiter per edge isolate
const ipRateLimits = new Map<string, { count: number; resetAt: number }>();

async function hashVerifierIp(ip: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ip));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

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

function adminJsonResponse(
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
      ...getAdminCorsHeaders(req),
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
      logRequestOutcome(request, response.status, startedAt, "viramayak-ops", env.HONEYBADGER_ENVIRONMENT || "production");
      return response;
    } catch (err: any) {
      logRequestOutcome(request, err instanceof HttpError ? err.status : 500, startedAt, "viramayak-ops", env.HONEYBADGER_ENVIRONMENT || "production");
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

      console.error("[CRITICAL VIRAMAYAK-OPS UNHANDLED EXCEPTION]", err);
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

      try {
        syncTransactionToGoogleForm(env, ctx, {
          eventType: "ORDER_RESERVATION_FAILED",
          orderId: "UNHANDLED_EXCEPTION",
          referenceCode: "ERROR",
          attendeeName: "System Exception",
          attendeePhone: "N/A",
          passDetails: `${request.method} ${url.pathname}`,
          totalAmount: 0,
          decisionNotes: `viramayak-ops Edge Exception: ${err?.message || "Unknown error"}`,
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
          service: "viramayak-ops",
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

    // Pause portal navigation and API writes before authentication or database work.
    // Scheduled and queue handlers remain independent of this HTTP-only switch.
    if (env.MAINTENANCE_MODE === "true") {
      return maintenanceResponse(request, getCorsHeaders(request));
    }

    // Keep legacy staff links behind the Cloudflare Access protected subdomains.
    if (url.hostname === "viramayak.live" && url.pathname === "/pos") {
      return Response.redirect(`https://pos.viramayak.live/${url.search}`, 302);
    }
    if (url.hostname === "viramayak.live" && url.pathname === "/cockpit") {
      return Response.redirect(`https://payment.viramayak.live/${url.search}`, 302);
    }
    if (url.pathname === "/summary" || url.pathname === "/sales") {
      return Response.redirect("https://ticket-summary-portal.paminduvidusaka.workers.dev", 302);
    }

    // 3. Edge Rate Limiter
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

    // Security helpers (dual-Gate Auth for Cockpit & Admin APIs)
    const isLocalStaffHost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    const isPosApi =
      url.pathname.startsWith("/api/pos/") || url.pathname.startsWith("/api/admin/pos/");
    const isCockpitApi = url.pathname.startsWith("/api/admin/") && !isPosApi;
    if (
      !isLocalStaffHost &&
      ((isPosApi && url.hostname !== "pos.viramayak.live") ||
        (isCockpitApi && url.hostname !== "payment.viramayak.live"))
    )
      return jsonResponse({ error: "Not Found" }, 404, {}, request);

    if (!env.TICKET_HMAC_SECRET) {
      console.error("[SECURITY] TICKET_HMAC_SECRET not configured — refusing to process request");
      return jsonResponse(
        { error: "This service is unavailable. Contact event support." },
        500,
        {},
        request,
      );
    }
    const configuredPin = (env.POS_PIN || env.VERIFIER_PIN || "").trim();
    if (!configuredPin) {
      console.error(
        "[SECURITY] POS_PIN or VERIFIER_PIN not configured — refusing to process request",
      );
      return jsonResponse(
        { error: "This service is unavailable. Contact event support." },
        500,
        {},
        request,
      );
    }

    const secretKey = env.TICKET_HMAC_SECRET.trim();

    // Gate 1: Cloudflare Zero Trust authenticated identity.
    // Any valid CF Access email is sufficient — the ZT policy itself controls who
    // can reach these subdomains. No separate VERIFIER_EMAILS allowlist is needed.
    const zeroTrustEmail = await verifiedStaffEmail(request, env);

    // Gate 1 requires a signed, unexpired Access assertion for this app's audience.
    const isGate1Passed = !!zeroTrustEmail;

    // Gate 2: Extract & verify PIN session cookie or authorization header
    const cookieHeader = request.headers.get("cookie") || "";
    const sessionCookies = (name: string): string[] =>
      cookieHeader
        .split(";")
        .map((part) => part.trim())
        .filter((part) => part.startsWith(`${name}=`) || part.startsWith(`__Secure-${name}=`))
        .map((part) => part.slice(part.indexOf("=") + 1));
    const authBearer = request.headers
      .get("authorization")
      ?.replace(/^Bearer\s+/i, "")
      .trim();
    // Older domain cookies may coexist with host cookies. Check every exact
    // cookie name so a stale cookie cannot shadow the current valid session.
    let isCockpitSessionPassed = false;
    for (const token of [...sessionCookies("viramayak_cockpit_session"), authBearer].filter(
      Boolean,
    )) {
      const session = await verifyStaffSession(token, secretKey, "cockpit");
      if (session.valid && session.email === zeroTrustEmail) {
        isCockpitSessionPassed = true;
        break;
      }
    }
    let isPosSessionPassed = false;
    for (const token of sessionCookies("viramayak_pos_session")) {
      const session = await verifyStaffSession(token, secretKey, "pos");
      // POS sessions now embed the operator's real ZT email. Validate against the
      // current request's CF Access identity so the session is bound to the person.
      if (session.valid && session.email === zeroTrustEmail) {
        isPosSessionPassed = true;
        break;
      }
    }
    const isGate2Passed = isCockpitSessionPassed;
    const isFullyUnlocked = Boolean(isGate1Passed && isCockpitSessionPassed);
    const isPosFullyUnlocked = Boolean(isGate1Passed && isPosSessionPassed);

    const reqAdminJsonResponse = (
      data: unknown,
      status = 200,
      extraHeaders: Record<string, string> = {},
    ) => adminJsonResponse(data, status, extraHeaders, request);

    // Pos client assets (served from the same Access-protected host as the UI)
    if (
      request.method === "GET" &&
      (url.hostname === "pos.viramayak.live" ||
        url.hostname === "localhost" ||
        url.hostname === "127.0.0.1") &&
      url.pathname === "/pos.css"
    ) {
      return staffAssetResponse(
        request,
        renderPosCss(),
        POS_CSS_VERSION,
        "text/css; charset=utf-8",
        getAdminCorsHeaders(request),
      );
    }

    if (
      request.method === "GET" &&
      (url.hostname === "pos.viramayak.live" ||
        url.hostname === "localhost" ||
        url.hostname === "127.0.0.1") &&
      url.pathname === "/pos.js"
    ) {
      return staffAssetResponse(
        request,
        renderPosClientJs(),
        POS_CLIENT_JS_VERSION,
        "text/javascript; charset=utf-8",
        {
          "Content-Security-Policy": "default-src 'none'; script-src 'self';",
          ...getAdminCorsHeaders(request),
        },
      );
    }

    // Pos web ui (served on pos.viramayak.live, /pos, /admin/pos)
    if (
      !url.pathname.startsWith("/api/") &&
      (url.hostname === "pos.viramayak.live" ||
        url.pathname === "/pos" ||
        url.pathname === "/admin/pos")
    ) {
      const nonceBytes = crypto.getRandomValues(new Uint8Array(18));
      const scriptNonce = btoa(String.fromCharCode(...nonceBytes));
      const posHtml = renderPosHtml(
        zeroTrustEmail || "",
        env.HONEYBADGER_API_KEY || "",
        env.HONEYBADGER_ENVIRONMENT || "production",
        env.HONEYBADGER_REVISION || "1.0.0",
      ).replace(/<script(?=[\s>])/gi, `<script nonce="${scriptNonce}"`);
      return new Response(posHtml, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store, must-revalidate",
          "CDN-Cache-Control": "no-store",
          "X-Frame-Options": "DENY",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "strict-origin-when-cross-origin",
          "Content-Security-Policy": `default-src 'self'; script-src 'self' 'nonce-${scriptNonce}' https://js.honeybadger.io; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' blob: data: https://viramayak.live; connect-src 'self' https://viramayak.live https://api.honeybadger.io; frame-ancestors 'none';`,
          ...getAdminCorsHeaders(request),
        },
      });
    }

    // Cockpit client (served from the same Access-protected host as the HTML)
    if (
      request.method === "GET" &&
      (url.hostname === "payment.viramayak.live" ||
        url.hostname === "localhost" ||
        url.hostname === "127.0.0.1") &&
      url.pathname === "/cockpit.css"
    ) {
      return staffAssetResponse(
        request,
        renderCockpitCss(),
        COCKPIT_CSS_VERSION,
        "text/css; charset=utf-8",
        getAdminCorsHeaders(request),
      );
    }

    if (
      request.method === "GET" &&
      (url.hostname === "payment.viramayak.live" ||
        url.hostname === "localhost" ||
        url.hostname === "127.0.0.1") &&
      url.pathname === "/cockpit.js"
    ) {
      return staffAssetResponse(
        request,
        renderCockpitClientJs(),
        COCKPIT_CLIENT_JS_VERSION,
        "text/javascript; charset=utf-8",
        {
          "Content-Security-Policy": "default-src 'none'; script-src 'self';",
          ...getAdminCorsHeaders(request),
        },
      );
    }

    // Cockpit web ui (served on payment.viramayak.live, /cockpit, /admin)
    if (
      !url.pathname.startsWith("/api/") &&
      ((url.hostname === "payment.viramayak.live" &&
        (url.pathname === "/" || url.pathname === "/admin" || url.pathname === "/cockpit")) ||
        url.pathname === "/cockpit" ||
        url.pathname === "/admin" ||
        url.pathname === "/admin/cockpit")
    ) {
      const nonceBytes = crypto.getRandomValues(new Uint8Array(18));
      const scriptNonce = btoa(String.fromCharCode(...nonceBytes));
      const cockpitHtml = renderCockpitHtml(
        env.HONEYBADGER_API_KEY || "",
        env.HONEYBADGER_ENVIRONMENT || "production",
        env.HONEYBADGER_REVISION || "1.0.0",
      ).replace(/<script(?=[\s>])/gi, `<script nonce="${scriptNonce}"`);
      return new Response(cockpitHtml, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store, must-revalidate",
          "CDN-Cache-Control": "no-store",
          "X-Frame-Options": "DENY",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "strict-origin-when-cross-origin",
          "Content-Security-Policy": `default-src 'self'; script-src 'self' 'nonce-${scriptNonce}' https://js.honeybadger.io; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' blob: data: https://viramayak.live; connect-src 'self' https://api.honeybadger.io; frame-src 'self' blob:; frame-ancestors 'none';`,
          ...getAdminCorsHeaders(request),
        },
      });
    }

    // Sales summary client assets (served from viramayak-ops)
    if (
      request.method === "GET" &&
      (url.pathname === "/summary.css" || url.pathname === "/styles.css")
    ) {
      return staffAssetResponse(
        request,
        renderSummaryCss(),
        SUMMARY_CSS_VERSION,
        "text/css; charset=utf-8",
        getAdminCorsHeaders(request),
      );
    }

    if (
      request.method === "GET" &&
      (url.pathname === "/summary.js" || url.pathname === "/app.js")
    ) {
      return staffAssetResponse(
        request,
        renderSummaryClientJs(),
        SUMMARY_CLIENT_JS_VERSION,
        "text/javascript; charset=utf-8",
        {
          "Content-Security-Policy": "default-src 'none'; script-src 'self' 'unsafe-inline';",
          ...getAdminCorsHeaders(request),
        },
      );
    }

    // Sales summary web ui (served on /summary, /sales, /admin/summary, /pos/summary)
    if (
      !url.pathname.startsWith("/api/") &&
      (url.pathname === "/summary" ||
        url.pathname === "/sales" ||
        url.pathname === "/admin/summary" ||
        url.pathname === "/pos/summary")
    ) {
      const summaryHtml = renderSummaryHtml(zeroTrustEmail || "");
      return new Response(summaryHtml, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store, must-revalidate",
          "CDN-Cache-Control": "no-store",
          "X-Frame-Options": "DENY",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "strict-origin-when-cross-origin",
          ...getAdminCorsHeaders(request),
        },
      });
    }

    // Sales summary json & api endpoints (/summary.json, /api/unlock, /api/logout)
    if (
      url.pathname === "/summary.json" ||
      url.pathname === "/api/unlock" ||
      url.pathname === "/api/logout"
    ) {
      const summaryRes = await handleReportRequest(request, env);
      if (summaryRes) return summaryRes;
    }

    // Admin auth apis
    // GET /api/admin/auth/session
    if (url.pathname === "/api/admin/auth/session") {
      return reqAdminJsonResponse({
        zeroTrustEmail: zeroTrustEmail || null,
        gate1Passed: isGate1Passed,
        gate2Passed: isCockpitSessionPassed,
        fullyUnlocked: isFullyUnlocked,
      });
    }

    if (url.pathname === "/api/admin/auth/logout" && request.method === "POST") {
      const isLocalHost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
      const cookieName = isLocalHost
        ? "viramayak_cockpit_session"
        : "__Secure-viramayak_cockpit_session";
      const response = reqAdminJsonResponse({ success: true }, 200, {
        "Set-Cookie": `${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
      });
      if (!isLocalHost)
        response.headers.append(
          "Set-Cookie",
          `${cookieName}=; Path=/; Domain=.viramayak.live; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
        );
      return response;
    }

    if (url.pathname === "/api/pos/auth/session") {
      return reqAdminJsonResponse({
        zeroTrustEmail: zeroTrustEmail || null,
        gate1Passed: isGate1Passed,
        gate2Passed: isPosSessionPassed,
        fullyUnlocked: isPosFullyUnlocked,
      });
    }

    if (url.pathname === "/api/pos/auth/logout" && request.method === "POST") {
      const isLocalHost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
      const cookieName = isLocalHost ? "viramayak_pos_session" : "__Secure-viramayak_pos_session";
      const response = reqAdminJsonResponse({ success: true }, 200, {
        "Set-Cookie": `${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
      });
      if (!isLocalHost)
        response.headers.append(
          "Set-Cookie",
          `${cookieName}=; Path=/; Domain=.viramayak.live; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
        );
      return response;
    }

    // PIN endpoints share a D1-backed lockout; BOTH cockpit and POS require CF ZT (Gate 1) + PIN (Gate 2).
    const isAdminPinEndpoint = url.pathname === "/api/admin/auth/verify-pin";
    const isPosPinEndpoint = url.pathname === "/api/pos/auth/verify-pin";
    if ((isAdminPinEndpoint || isPosPinEndpoint) && request.method === "POST") {
      // Gate 1 is mandatory for both POS and Cockpit — CF Zero Trust authenticated identity required.
      if (!isGate1Passed) {
        return reqAdminJsonResponse(
          {
            error: "Sign in with an authorized staff account before entering your PIN.",
          },
          403,
        );
      }
      let pin = "";
      try {
        const body: any = await parseJsonLimited(request, 2 * 1024);
        pin = (body?.pin || "").toString().trim();
      } catch {
        return reqAdminJsonResponse({ error: "Enter your six-digit PIN." }, 400);
      }

      const endpointPin = isPosPinEndpoint
        ? (env.POS_PIN || env.VERIFIER_PIN || "").trim()
        : (env.VERIFIER_PIN || "").trim();
      const isPinValid = Boolean(endpointPin) && constantTimeStringEqual(pin, endpointPin);
      if (!env.DB) {
        return reqAdminJsonResponse(
          { error: "Staff sign-in is temporarily unavailable. Please try again." },
          503,
        );
      }

      const lockoutKey = await hashVerifierIp(clientIp, secretKey);
      const activeLock = await env.DB.prepare(
        "SELECT 1 AS locked FROM verifier_pin_attempts WHERE ip_key = ? AND datetime(locked_until) > datetime('now')",
      )
        .bind(lockoutKey)
        .first();
      if (activeLock) {
        return reqAdminJsonResponse(
          { error: "Too many incorrect PIN attempts. Please wait 15 minutes before trying again." },
          429,
        );
      }

      if (isPinValid) {
        const ipKey = lockoutKey;
        await env.DB.prepare("DELETE FROM verifier_pin_attempts WHERE ip_key = ?")
          .bind(ipKey)
          .run();
      } else {
        const ipKey = lockoutKey;
        try {
          await env.DB.prepare(
            `INSERT INTO verifier_pin_attempts
               (ip_key, attempt_count, window_started_at, locked_until, updated_at)
             VALUES (?, 1, datetime('now'), NULL, datetime('now'))
             ON CONFLICT(ip_key) DO UPDATE SET
               attempt_count = CASE
                 WHEN verifier_pin_attempts.locked_until IS NOT NULL
                   AND datetime(verifier_pin_attempts.locked_until) > datetime('now')
                   THEN verifier_pin_attempts.attempt_count
                 WHEN datetime(verifier_pin_attempts.window_started_at) <= datetime('now', '-15 minutes')
                   THEN 1
                 ELSE verifier_pin_attempts.attempt_count + 1
               END,
               window_started_at = CASE
                 WHEN verifier_pin_attempts.locked_until IS NOT NULL
                   AND datetime(verifier_pin_attempts.locked_until) > datetime('now')
                   THEN verifier_pin_attempts.window_started_at
                 WHEN datetime(verifier_pin_attempts.window_started_at) <= datetime('now', '-15 minutes')
                   THEN datetime('now')
                 ELSE verifier_pin_attempts.window_started_at
               END,
               locked_until = CASE
                 WHEN verifier_pin_attempts.locked_until IS NOT NULL
                   AND datetime(verifier_pin_attempts.locked_until) > datetime('now')
                   THEN verifier_pin_attempts.locked_until
                 WHEN datetime(verifier_pin_attempts.window_started_at) <= datetime('now', '-15 minutes')
                   THEN NULL
                 WHEN verifier_pin_attempts.attempt_count + 1 >= 5
                   THEN datetime('now', '+15 minutes')
                 ELSE verifier_pin_attempts.locked_until
               END,
               updated_at = datetime('now')`,
          )
            .bind(ipKey)
            .run();
        } catch (error) {
          console.error("[PIN Rate Limit] Failed to update shared lockout state:", error);
          return reqAdminJsonResponse(
            { error: "Staff sign-in is temporarily unavailable. Please try again." },
            503,
          );
        }
        const pinState: any = await env.DB.prepare(
          "SELECT attempt_count, locked_until FROM verifier_pin_attempts WHERE ip_key = ?",
        )
          .bind(ipKey)
          .first();
        if (!pinState) {
          return reqAdminJsonResponse(
            { error: "Staff sign-in is temporarily unavailable. Please try again." },
            503,
          );
        }
        const attempts = Number(pinState.attempt_count) || 1;
        const lockedUntilEpoch = pinState.locked_until
          ? Date.parse(String(pinState.locked_until).replace(" ", "T") + "Z")
          : 0;
        if (lockedUntilEpoch > now) {
          const remainingMins = Math.ceil((lockedUntilEpoch - now) / 60000);
          return reqAdminJsonResponse(
            {
              error: `Too many incorrect PIN attempts. Try again in ${remainingMins} minute(s).`,
            },
            429,
          );
        }

        if (attempts >= 5) {
          return reqAdminJsonResponse(
            {
              error: "Too many incorrect PIN attempts. Account locked for 15 minutes.",
            },
            429,
          );
        }
        return reqAdminJsonResponse(
          {
            error: `Incorrect six-digit PIN. (${attempts}/5 attempts)`,
          },
          401,
        );
      }

      // Session token encodes the operator's real CF ZT identity for both cockpit and POS.
      // This ensures operator attribution (reviewed_by, locked_by) always reflects the real person.
      const operatorEmail = zeroTrustEmail || "";
      const expiresAt = Date.now() + 8 * 60 * 60 * 1000;
      const token = await signStaffSession(
        operatorEmail,
        expiresAt,
        secretKey,
        isPosPinEndpoint ? "pos" : "cockpit",
      );
      const isLocalHost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
      const cookieBaseName = isPosPinEndpoint
        ? "viramayak_pos_session"
        : "viramayak_cockpit_session";
      const cookieName = isLocalHost ? cookieBaseName : `__Secure-${cookieBaseName}`;
      const cookieVal = `${cookieName}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=28800`;

      return reqAdminJsonResponse(
        {
          success: true,
          email: operatorEmail,
          expiresAt,
          message: isPosPinEndpoint
            ? "POS station unlocked."
            : "Cockpit PIN verified successfully.",
        },
        200,
        { "Set-Cookie": cookieVal },
      );
    }

    // Modular route dispatchers (pos & admin)
    const posResponse = await handlePosRoutes({
      request,
      env,
      ctx,
      url,
      zeroTrustEmail: zeroTrustEmail || null,
      isGate1Passed,
      isFullyUnlocked: isPosFullyUnlocked,
      isGate2Passed: isPosSessionPassed,
      secretKey,
      adminJsonResponse: reqAdminJsonResponse,
      jsonResponse: (data, status = 200, extra = {}) => jsonResponse(data, status, extra, request),
    });
    if (posResponse) return posResponse;

    const adminResponse = await handleAdminRoutes({
      request,
      env,
      ctx,
      url,
      isFullyUnlocked,
      isGate2Passed,
      zeroTrustEmail: zeroTrustEmail || undefined,
      secretKey,
      CORS_HEADERS: getCorsHeaders(request),
      jsonResponse: (data, status = 200, extra = {}) => jsonResponse(data, status, extra, request),
      adminJsonResponse: reqAdminJsonResponse,
    });
    if (adminResponse) return adminResponse;

    // Unmatched operations route
    return jsonResponse(
      {
        error: "Not Found",
        message: `No route matched ${request.method} ${url.pathname} on viramayak-ops`,
      },
      404,
      {},
      request,
    );
  },

  // Scheduled cron sweeper (reclaim seats on expired orders every 3 minutes)
  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    const startTime = Date.now();
    ctx.waitUntil(
      (async () => {
        try {
          const [replay, sweep] = await Promise.allSettled([
            replayOutboxTasks(env),
            sweepExpiredOrders(env, ctx),
          ]);
          if (sweep.status === "rejected") throw sweep.reason;
          const result = sweep.value;
          if (result.error) throw result.error;
          if (replay.status === "rejected") throw replay.reason;
          console.info(JSON.stringify({ event: "ops_cron_complete", service: "viramayak-ops",
            durationMs: Date.now() - startTime,
            replayed: replay.value,
          }));
          if (env.HONEYBADGER_CHECKIN_ID) {
            await pingHoneybadgerCheckIn(env.HONEYBADGER_CHECKIN_ID, {
              status: "success",
              duration: Date.now() - startTime,
            });
          }
        } catch (sweepErr) {
          console.error("[CRITICAL EXPIRED ORDER SWEEPER CRASH]", sweepErr);
          console.error(JSON.stringify({ event: "ops_cron_failure", service: "viramayak-ops", duration_ms: Date.now() - startTime }));
          reportErrorToHoneybadger(
            sweepErr,
            env.HONEYBADGER_API_KEY,
            ctx,
            {
              type: "CRON_SWEEPER_FAILURE",
              cron: event.cron,
              scheduledTime: event.scheduledTime,
            },
            env.HONEYBADGER_ENVIRONMENT || "production",
          );
          if (env.HONEYBADGER_CHECKIN_ID) {
            await pingHoneybadgerCheckIn(env.HONEYBADGER_CHECKIN_ID, {
              status: "error",
              duration: Date.now() - startTime,
            });
          }
        }
      })(),
    );
  },

  // Cloudflare queue consumer (bundled background tasks: emails, DR, OCR)
  async queue(batch: MessageBatch<any>, env: Env, ctx: ExecutionContext): Promise<void> {
    await handleQueueBatch(batch, env, ctx);
  },
};
