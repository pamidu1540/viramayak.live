// SPDX-License-Identifier: MPL-2.0
/** Operations report authentication; ledger aggregation is shared with the summary portal. */
import type { Env } from "../index";
import { collectSummary } from "../lib/summary-collector.mjs";
export { SUMMARY_SQL, collectSummary } from "../lib/summary-collector.mjs";
const SESSION_SECONDS = 12 * 60 * 60;
const encoder = new TextEncoder();

// Report authentication & session management

export const SUMMARY_SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};

function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return Response.json(data, {
    status,
    headers: {
      ...SUMMARY_SECURITY_HEADERS,
      "Cache-Control": "private, no-store",
      Vary: "Cookie",
      ...extra,
    },
  });
}

function base64url(bytes: ArrayBuffer | Uint8Array): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function signatureBytes(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) return null;
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/") + "="), (c) =>
    c.charCodeAt(0),
  );
}

function signingKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function cookie(name: string, token: string, seconds: number, secure = true): string {
  const secStr = secure ? "; Secure" : "";
  return `${name}=${token}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Strict${secStr}`;
}

async function validSession(request: Request, key: CryptoKey): Promise<boolean> {
  const cookieHeader = request.headers.get("Cookie") || "";
  const values = cookieHeader
    .split(";")
    .map((value) => value.trim())
    .filter(
      (value) => value.startsWith("__Host-ticket_portal=") || value.startsWith("ticket_portal="),
    );
  if (values.length < 1) return false;
  const token = values[0].slice(values[0].indexOf("=") + 1);
  const parts = token.split(".");
  if (
    parts.length !== 4 ||
    parts[0] !== "v1" ||
    !/^\d{10}$/.test(parts[1]) ||
    !/^[a-f0-9]{32}$/.test(parts[2])
  )
    return false;
  const expires = Number(parts[1]),
    now = Math.floor(Date.now() / 1000);
  if (expires <= now || expires > now + SESSION_SECONDS) return false;
  const signature = signatureBytes(parts[3]);
  if (!signature) return false;
  return crypto.subtle.verify(
    "HMAC",
    key,
    signature as any,
    encoder.encode(parts.slice(0, 3).join(".")),
  );
}

async function readPin(request: Request): Promise<string | null> {
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") return null;
  const length = request.headers.get("Content-Length");
  if (length && (!/^\d+$/.test(length) || Number(length) > 256)) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 256) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (body && typeof body.pin === "string") {
      const trimmed = body.pin.trim();
      return /^\d{6,8}$/.test(trimmed) ? trimmed : null;
    }
    return null;
  } catch {
    return null;
  }
}

export async function handleReportRequest(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (!["/summary.json", "/api/unlock", "/api/logout"].includes(url.pathname)) return null;

  try {
    const expectedMethod = url.pathname === "/summary.json" ? "GET" : "POST";
    if (request.method !== expectedMethod) {
      return json({ error: "Method not allowed" }, 405, { Allow: expectedMethod });
    }

    const configuredPin = (env.PORTAL_PIN || env.POS_PIN || env.VERIFIER_PIN || "").trim();
    const sessionSecret = (env.PORTAL_SESSION_KEY || env.TICKET_HMAC_SECRET || "").trim();

    if (!configuredPin || !sessionSecret || sessionSecret.length < 16) {
      console.error("[summary] Portal PIN or secret not configured properly");
      return json({ error: "Portal unavailable" }, 503);
    }

    if (expectedMethod === "POST" && request.headers.get("Sec-Fetch-Site") === "cross-site") {
      return json({ error: "Request not allowed" }, 403);
    }

    const isSecure = url.protocol === "https:";
    const cookieName = isSecure ? "__Host-ticket_portal" : "ticket_portal";

    if (url.pathname === "/api/logout") {
      return json({ ok: true }, 200, { "Set-Cookie": cookie(cookieName, "", 0, isSecure) });
    }

    const key = await signingKey(sessionSecret);

    if (url.pathname === "/summary.json") {
      const hasValidSession = await validSession(request, key);
      if (!hasValidSession) {
        return json({ error: "Enter your PIN to continue" }, 401, {
          "Set-Cookie": cookie(cookieName, "", 0, isSecure),
        });
      }
      const data = await collectSummary(env);
      return json(data);
    }

    // POST /api/unlock
    const pin = await readPin(request);
    if (!pin) {
      return json({ error: "Enter your station PIN" }, 400);
    }

    const expected = await crypto.subtle.sign("HMAC", key, encoder.encode(`pin:${configuredPin}`));
    const isMatch = await crypto.subtle.verify("HMAC", key, expected, encoder.encode(`pin:${pin}`));
    if (!isMatch) {
      return json({ error: "Incorrect PIN. Try again." }, 401);
    }

    const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
    const payload = `v1.${expires}.${crypto.randomUUID().replaceAll("-", "")}`;
    const signature = base64url(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
    return json({ ok: true }, 200, {
      "Set-Cookie": cookie(cookieName, `${payload}.${signature}`, SESSION_SECONDS, isSecure),
    });
  } catch (err: any) {
    console.error(
      JSON.stringify({ event: "portal_request_failed", path: url.pathname, error: err?.message }),
    );
    return json({ error: "Portal unavailable" }, 503);
  }
}
