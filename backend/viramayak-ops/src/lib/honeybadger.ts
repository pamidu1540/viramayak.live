// SPDX-License-Identifier: MPL-2.0
import Honeybadger from "@honeybadger-io/js";

let isConfigured = false;
let missingKeyWarningLogged = false;

const SENSITIVE_KEY_PARTS = [
  "authorization",
  "cookie",
  "password",
  "secret",
  "token",
  "signature",
  "apikey",
  "session",
  "credential",
  "email",
  "phone",
  "attendeename",
  "qrpayload",
  "ocrtext",
];

function isSensitiveKey(key: string): boolean {
  const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return (
    ["pin", "nic", "body"].includes(normalizedKey) ||
    normalizedKey.startsWith("pin") ||
    normalizedKey.endsWith("pin") ||
    SENSITIVE_KEY_PARTS.some((part) => normalizedKey.includes(part))
  );
}

/**
 * Strips and redacts sensitive keys from error context.
 */
function sanitizeText(value: string): string {
  return value
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[REDACTED_EMAIL]")
    .replace(/https?:\/\/[^\s<>"']+/gi, (value) => {
      try { const url = new URL(value); url.search = ""; url.hash = ""; url.username = ""; url.password = ""; return url.toString(); }
      catch { return "[REDACTED_URL]"; }
    })
    .replace(/\b(pin|token|password|secret|signature|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
    .slice(0, 2000);
}

export function sanitizeData(data: unknown, depth = 0): unknown {
  if (depth > 5) return "[TRUNCATED]";
  if (data === null || data === undefined || typeof data === "boolean" || typeof data === "number")
    return data;
  if (typeof data === "string") return sanitizeText(data);
  if (typeof data !== "object") return String(data);

  if (Array.isArray(data)) {
    return data.slice(0, 50).map((item) => sanitizeData(item, depth + 1));
  }

  const sanitized: Record<string, unknown> = {};
  for (const [index, [key, value]] of Object.entries(data as Record<string, unknown>).entries()) {
    if (index >= 100) {
      sanitized.__truncated = true;
      break;
    }
    if (isSensitiveKey(key)) {
      sanitized[key] = "[REDACTED]";
    } else sanitized[key] = sanitizeData(value, depth + 1);
  }
  return sanitized;
}

/**
 * Configure Honeybadger on the edge isolate with noise filtering and PII sanitization.
 */
export function configureHoneybadger(apiKey?: string, environment = "production") {
  if (!apiKey || isConfigured) return;

  Honeybadger.configure({
    apiKey: apiKey.trim(),
    environment,
    breadcrumbsEnabled: true,
  });

  // Noise reduction and privacy filter before sending to Honeybadger
  Honeybadger.beforeNotify((notice: any) => {
    // Callers identify expected business conflicts/cancellation explicitly.
    // A status alone cannot distinguish an auth regression from a user mistake.
    if (notice.context?.expected === true || notice.context?.cancelledByUser === true) return false;

    // 2. Sanitize context & request parameters
    if (notice.context) {
      notice.context = sanitizeData(notice.context);
    }
    if (notice.params) {
      notice.params = sanitizeData(notice.params);
    }
    for (const key of ["message", "url", "stack", "backtrace", "breadcrumbs", "headers", "request", "causes"]) {
      if (notice[key]) notice[key] = sanitizeData(notice[key]);
    }
    return true;
  });

  isConfigured = true;
}

/**
 * Extracts useful non-PII Cloudflare Worker edge metadata.
 */
export function buildEdgeContext(
  request?: Request,
  extra: Record<string, any> = {},
): Record<string, any> {
  if (!request) return (sanitizeData(extra) as Record<string, any>) || {};

  const cf = (request as any).cf;
  let sanitizedUrl = request.url;
  try {
    const rawUrl = new URL(request.url);
    // Query strings can contain signed URLs and arbitrary customer data.
    rawUrl.search = "";
    rawUrl.hash = "";
    sanitizedUrl = rawUrl.toString();
  } catch {}

  return (
    (sanitizeData({
      ...extra,
      rayId: request.headers.get("cf-ray") || undefined,
      country: request.headers.get("cf-ipcountry") || cf?.country || undefined,
      colo: cf?.colo || undefined,
      asn: cf?.asn || undefined,
      method: request.method,
      url: sanitizedUrl,
      userAgent: request.headers.get("user-agent") || undefined,
    }) as Record<string, any>) || {}
  );
}

/**
 * Dispatches an error report to Honeybadger non-blockingly using ctx.waitUntil.
 */
export function reportErrorToHoneybadger(
  error: any,
  apiKey?: string,
  ctx?: { waitUntil: (promise: Promise<any>) => void },
  contextData: Record<string, any> = {},
  environment = "production",
) {
  if (!apiKey?.trim()) {
    if (!missingKeyWarningLogged) {
      console.warn("[Honeybadger] Reporting disabled: HONEYBADGER_API_KEY is not configured.");
      missingKeyWarningLogged = true;
    }
    return;
  }
  configureHoneybadger(apiKey, environment);

  const notifyPromise = (async () => {
    try {
      await Honeybadger.notifyAsync(error, {
          context: contextData,
        });
    } catch (e) {
      console.warn(
        "[Honeybadger] Notification request failed.",
        e instanceof Error ? e.name : "Unknown error",
      );
    }
  })();

  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(notifyPromise);
  }
}

/** Capture a handled infrastructure failure without retaining its request body. */
export function reportRequestError(
  error: unknown,
  env: { HONEYBADGER_API_KEY?: string; HONEYBADGER_ENVIRONMENT?: string },
  ctx: { waitUntil: (promise: Promise<any>) => void },
  request: Request,
  action: string,
): void {
  reportErrorToHoneybadger(error, env.HONEYBADGER_API_KEY, ctx,
    buildEdgeContext(request, { action, handled: true }), env.HONEYBADGER_ENVIRONMENT || "production");
}

/** Small structured API outcome for platform logs; no credentials or request data. */
export function logRequestOutcome(request: Request, status: number, startedAt: number, service: string, environment = "production"): void {
  const path = new URL(request.url).pathname;
  if (!path.startsWith("/api/") && status < 500) return;
  console.info(JSON.stringify({ event: "http_request", service, env: environment,
    method: request.method, path, status, duration_ms: Math.max(0, Date.now() - startedAt),
    ray_id: request.headers.get("cf-ray") || undefined }));
}

/**
 * Pings Honeybadger check-in endpoint for scheduled cron monitoring.
 * Await from the scheduled handler's ctx.waitUntil promise. Reporting failures
 * must not reject the cron job or disclose the credential in the check-in URL.
 */
export async function pingHoneybadgerCheckIn(
  checkInId?: string,
  data?: { status?: "success" | "error"; duration?: number },
): Promise<void> {
  if (!checkInId) return;
  const trimmedId = checkInId.trim();
  if (!trimmedId) return;

  const url = `https://api.honeybadger.io/v1/check_in/${encodeURIComponent(trimmedId)}`;
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let failure: string;
    try {
      const response = await fetch(url, {
        method: data ? "POST" : "GET",
        ...(data ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ check_in: data }),
        } : {}),
        signal: AbortSignal.timeout(10000),
      });
      // Release the connection before another attempt; the response body is unused.
      await response.body?.cancel().catch(() => {});
      if (response.ok) {
        console.info("[HONEYBADGER_CHECKIN_DELIVERED]", {
          attempts: attempt,
          jobStatus: data?.status || "alive",
        });
        return;
      }
      failure = `HTTP ${response.status}`;
      if (response.status !== 408 && response.status !== 429 && response.status < 500) {
        console.warn("[HONEYBADGER_CHECKIN_FAILED]", { attempts: attempt, reason: failure });
        return;
      }
    } catch (error) {
      // A fetch error may contain the URL, whose path is a secret credential.
      failure = error instanceof Error ? error.name : "NetworkError";
    }
    if (attempt === maxAttempts) {
      console.warn("[HONEYBADGER_CHECKIN_FAILED]", { attempts: attempt, reason: failure });
      return;
    }
    console.warn("[HONEYBADGER_CHECKIN_RETRY]", { attempt, reason: failure });
    const delay = 250 * 2 ** (attempt - 1) + Math.floor(Math.random() * 100);
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}
