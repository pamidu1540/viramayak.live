// SPDX-License-Identifier: MPL-2.0
import { claimPinAttempt, resetSourceAttempts } from "./pin-limits.mjs";

const SESSION_SECONDS = 12 * 60 * 60;
const encoder = new TextEncoder();

export const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};

function json(data, status = 200, extra = {}) {
  return Response.json(data, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "Cache-Control": "private, no-store",
      Vary: "Cookie",
      ...extra,
    },
  });
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function signatureBytes(value) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) return null;
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/") + "="), (c) =>
    c.charCodeAt(0),
  );
}

function signingKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function cookieSettings(env) {
  // Only the loopback Node adapter supplies this flag. It is not a Worker variable.
  const local = env.PORTAL_LOCAL_PREVIEW === true;
  return {
    name: local ? "ticket_portal_local" : "__Host-ticket_portal",
    secure: local ? "" : "; Secure",
  };
}

function cookie(env, token, seconds) {
  const settings = cookieSettings(env);
  return `${settings.name}=${token}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Strict${settings.secure}`;
}

async function validSession(request, env, key) {
  const name = cookieSettings(env).name;
  const values = (request.headers.get("Cookie") || "")
    .split(";")
    .map((value) => value.trim())
    .filter((value) => value.startsWith(`${name}=`));
  if (values.length !== 1) return false;
  const token = values[0].slice(name.length + 1);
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
  return crypto.subtle.verify("HMAC", key, signature, encoder.encode(parts.slice(0, 3).join(".")));
}

async function readPin(request) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") return null;
  const length = request.headers.get("Content-Length");
  if (length && (!/^\d+$/.test(length) || Number(length) > 256)) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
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
    return body && typeof body.pin === "string" && /^\d{8}$/.test(body.pin) ? body.pin : null;
  } catch {
    return null;
  }
}

export async function handleReportRequest(request, env, snapshot) {
  const url = new URL(request.url);
  if (!["/summary.json", "/api/unlock", "/api/logout"].includes(url.pathname)) return null;
  try {
    const expectedMethod = url.pathname === "/summary.json" ? "GET" : "POST";
    if (request.method !== expectedMethod)
      return json({ error: "Method not allowed" }, 405, { Allow: expectedMethod });
    if (url.protocol !== "https:" && env.PORTAL_LOCAL_PREVIEW !== true)
      return json({ error: "Portal unavailable" }, 503);
    if (
      !/^\d{8}$/.test(env.PORTAL_PIN || "") ||
      typeof env.PORTAL_SESSION_KEY !== "string" ||
      env.PORTAL_SESSION_KEY.length < 32
    ) {
      return json({ error: "Portal unavailable" }, 503);
    }
    if (
      expectedMethod === "POST" &&
      (request.headers.get("Origin") !== url.origin ||
        request.headers.get("Sec-Fetch-Site") === "cross-site")
    ) {
      return json({ error: "Request not allowed" }, 403);
    }
    if (url.pathname === "/api/logout")
      return json({ ok: true }, 200, { "Set-Cookie": cookie(env, "", 0) });

    const key = await signingKey(env.PORTAL_SESSION_KEY);
    if (url.pathname === "/summary.json") {
      if (!(await validSession(request, env, key)))
        return json({ error: "Enter your PIN to continue" }, 401, {
          "Set-Cookie": cookie(env, "", 0),
        });
      if (!snapshot) return json({ error: "Sales summary unavailable" }, 503);
      // Resolve live data only after session validation. Local preview supplies a sample object.
      return json(typeof snapshot === "function" ? await snapshot() : snapshot);
    }

    const pin = await readPin(request);
    if (pin === null) return json({ error: "Enter an eight-digit PIN" }, 400);
    const admission = await claimPinAttempt(request, env, key);
    if (!admission.allowed)
      return json({ error: "Too many attempts. Please wait before trying again." }, 429, {
        "Retry-After": String(admission.retryAfter),
      });
    // Web Crypto verification compares the MAC, avoiding a direct secret comparison.
    const expected = await crypto.subtle.sign("HMAC", key, encoder.encode(`pin:${env.PORTAL_PIN}`));
    if (!(await crypto.subtle.verify("HMAC", key, expected, encoder.encode(`pin:${pin}`))))
      return json({ error: "Incorrect PIN. Try again." }, 401);
    await resetSourceAttempts(env, admission.sourceKey);
    const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
    const payload = `v1.${expires}.${crypto.randomUUID().replaceAll("-", "")}`;
    const signature = base64url(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
    return json({ ok: true }, 200, {
      "Set-Cookie": cookie(env, `${payload}.${signature}`, SESSION_SECONDS),
    });
  } catch {
    // Do not log PINs, cookies, request bodies, or report contents.
    console.error(JSON.stringify({ event: "portal_request_failed", path: url.pathname }));
    return json({ error: "Portal unavailable" }, 503);
  }
}
