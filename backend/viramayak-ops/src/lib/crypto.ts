// SPDX-License-Identifier: MPL-2.0
/**
 * Cryptographic Anti-Tamper & Signing Utilities
 * Implements HMAC-SHA256 digital signatures and secondary database verification keys.
 */

export async function generateTicketHmac(
  payload: {
    ticketId: string;
    orderId: string;
    categoryId: string;
    attendeeName: string;
  },
  secretKey: string,
): Promise<string> {
  if (!secretKey) {
    throw new Error("[crypto] HMAC secret not configured. Set TICKET_HMAC_SECRET in environment.");
  }
  const enc = new TextEncoder();
  const rawData = `${payload.ticketId}:${payload.orderId}:${payload.categoryId}:${payload.attendeeName}`;

  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const signature = await crypto.subtle.sign("HMAC", key, enc.encode(rawData));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32); // 32-character compact signature for QR readability
}

export async function verifyTicketHmac(
  payload: {
    ticketId: string;
    orderId: string;
    categoryId: string;
    attendeeName: string;
  },
  signatureToVerify: string,
  secretKey: string,
): Promise<boolean> {
  const expectedHmac = await generateTicketHmac(payload, secretKey);
  if (typeof signatureToVerify !== "string" || typeof expectedHmac !== "string") {
    return false;
  }
  const a = new TextEncoder().encode(expectedHmac);
  const b = new TextEncoder().encode(signatureToVerify);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function generateSecondarySecurityKey(): string {
  // 64-character high-entropy audit key, completely hidden from attendees
  const randomBytes = new Uint8Array(32);
  crypto.getRandomValues(randomBytes);
  return (
    "v2_sec_" +
    Array.from(randomBytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
  );
}

export function generateMeaningfulRefCode(): string {
  // Pure alphanumeric Crockford base32 alphabet (no 0/O, 1/I) - 32 chars
  const chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const bytes = new Uint8Array(5); // 32^5 = ~33.5 million unique space
  crypto.getRandomValues(bytes);
  let randomPart = "";
  for (let i = 0; i < 5; i++) {
    randomPart += chars[bytes[i] % chars.length];
  }
  return `VMK${randomPart}`;
}

export type StaffSessionPurpose = "cockpit" | "pos";

export async function signStaffSession(
  email: string,
  expiresAt: number,
  secretKey: string,
  purpose: StaffSessionPurpose,
): Promise<string> {
  if (!secretKey) {
    throw new Error(
      "[crypto] Cockpit secret not configured. Set TICKET_HMAC_SECRET in environment.",
    );
  }
  const enc = new TextEncoder();
  const payload = `v2:${purpose}:${email}:${expiresAt}`;
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  const sigHex = Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${payload}.${sigHex}`;
}

export async function verifyStaffSession(
  cookieValue: string | undefined,
  secretKey: string,
  expectedPurpose: StaffSessionPurpose,
): Promise<{ valid: boolean; email?: string }> {
  if (!cookieValue || !secretKey) return { valid: false };
  if (cookieValue.length > 512) return { valid: false };
  // Email addresses in the payload can contain periods. Only the final period
  // separates the payload from its fixed-length HMAC signature.
  const signatureSeparator = cookieValue.lastIndexOf(".");
  if (signatureSeparator <= 0) return { valid: false };
  const payload = cookieValue.slice(0, signatureSeparator);
  const sigHex = cookieValue.slice(signatureSeparator + 1);
  const subParts = payload.split(":");
  if (subParts.length !== 4) return { valid: false };
  const [version, purpose, email, expStr] = subParts;
  if (
    version !== "v2" ||
    purpose !== expectedPurpose ||
    !email ||
    email.length > 254 ||
    !/^\d{13}$/.test(expStr)
  )
    return { valid: false };
  const expiresAt = Number(expStr);
  if (!Number.isSafeInteger(expiresAt) || Date.now() >= expiresAt) {
    return { valid: false };
  }

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  const expectedSigHex = Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  if (
    !/^[a-f0-9]{64}$/i.test(sigHex) ||
    !constantTimeStringEqual(sigHex.toLowerCase(), expectedSigHex)
  ) {
    return { valid: false };
  }

  return { valid: true, email };
}

export function generateCsprngId(prefix: string, byteLength: number = 8): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${prefix}_${hex}`;
}

interface CachedJwks {
  keys: Array<{ kid: string; alg: string; [key: string]: any }>;
  fetchedAt: number;
}
const JWKS_CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_JWKS_ISSUERS = 8;
const MAX_IMPORTED_KEYS = 32;
const jwksCache = new Map<string, CachedJwks>();
const importedKeyCache = new Map<string, { key: CryptoKey; expiresAt: number }>();

function cacheSetBounded<K, V>(cache: Map<K, V>, key: K, value: V, maxEntries: number): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

/** Compare configured credentials without returning on the first differing character. */
export function constantTimeStringEqual(actual: string, expected: string): boolean {
  const a = new TextEncoder().encode(actual);
  const b = new TextEncoder().encode(expected);
  let difference = a.length ^ b.length;
  const maxLength = Math.max(a.length, b.length);
  for (let i = 0; i < maxLength; i++) difference |= (a[i] || 0) ^ (b[i] || 0);
  return difference === 0;
}

function base64UrlToUint8Array(base64Url: string): Uint8Array {
  let base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4) {
    base64 += "=";
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Cryptographically verifies a Clerk Session JWT using RSA public keys from Clerk's JWKS.
 * Validates expiration (exp), not-before (nbf), and RS256 signature. (CRIT-02 remediation)
 */
export async function verifyClerkJwt(
  token: string,
  env?: any,
): Promise<{
  valid: boolean;
  userId?: string;
  email?: string;
}> {
  if (!token || typeof token !== "string") return { valid: false };
  const parts = token.split(".");
  if (parts.length !== 3) return { valid: false };

  try {
    // 1. Decode header and payload
    const header = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(parts[0])));
    const payload = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(parts[1])));

    // Clerk session tokens must be unexpired and issued by this application's Clerk instance.
    const nowSec = Math.floor(Date.now() / 1000);
    const expectedIssuer = String(env?.CLERK_JWT_ISSUER || "https://clerk.viramayak.live").replace(
      /\/$/,
      "",
    );
    const actualIssuer = typeof payload.iss === "string" ? payload.iss.replace(/\/$/, "") : "";
    if (
      header.alg !== "RS256" ||
      !Number.isFinite(payload.exp) ||
      nowSec > payload.exp + 60 ||
      actualIssuer !== expectedIssuer
    ) {
      return { valid: false };
    }
    if (payload.nbf !== undefined && (!Number.isFinite(payload.nbf) || nowSec < payload.nbf - 60)) {
      return { valid: false };
    }

    const userId = typeof payload.sub === "string" ? payload.sub : "";
    const email = payload.email || payload.primary_email || payload.email_address;
    if (!userId) return { valid: false };

    if (env?.CLERK_JWT_AUDIENCE) {
      const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
      if (!audiences.includes(env.CLERK_JWT_AUDIENCE)) return { valid: false };
    }

    if (env?.CLERK_JWT_ALLOWED_PARTIES) {
      const allowedParties = String(env.CLERK_JWT_ALLOWED_PARTIES)
        .split(",")
        .map((party: string) => party.trim())
        .filter(Boolean);
      if (!allowedParties.includes(payload.azp)) return { valid: false };
    }

    // In mock unit test environments, allow bypass if explicitly configured
    if (env?.ENVIRONMENT === "test" && payload.test_bypass) {
      return { valid: true, userId, email };
    }

    const kid = header.kid;
    if (!kid) return { valid: false };

    const jwksUrl = env?.CLERK_JWKS_URL || "https://clerk.viramayak.live/.well-known/jwks.json";
    const keyCacheId = `${jwksUrl}\n${kid}`;
    const now = Date.now();
    const cachedKey = importedKeyCache.get(keyCacheId);
    let cryptoKey = cachedKey && cachedKey.expiresAt > now ? cachedKey.key : undefined;
    if (!cryptoKey) {
      importedKeyCache.delete(keyCacheId);
      let issuerJwks = jwksCache.get(jwksUrl);
      if (
        !issuerJwks ||
        now - issuerJwks.fetchedAt > JWKS_CACHE_TTL_MS ||
        !issuerJwks.keys.some((k) => k.kid === kid)
      ) {
        const res = await fetch(jwksUrl, { signal: AbortSignal.timeout(5000) });
        if (!res.ok) {
          console.error(`[Clerk Auth] Failed to fetch JWKS: HTTP ${res.status}`);
          return { valid: false };
        }
        const data = (await res.json()) as any;
        if (!Array.isArray(data?.keys) || data.keys.length > 100) return { valid: false };
        issuerJwks = { keys: data.keys, fetchedAt: now };
        cacheSetBounded(jwksCache, jwksUrl, issuerJwks, MAX_JWKS_ISSUERS);
      }

      const matchingKey = issuerJwks.keys.find(
        (k) => k.kid === kid && k.kty === "RSA" && (!k.alg || k.alg === "RS256"),
      );
      if (!matchingKey) {
        return { valid: false };
      }

      cryptoKey = await crypto.subtle.importKey(
        "jwk",
        matchingKey as unknown as JsonWebKey,
        {
          name: "RSASSA-PKCS1-v1_5",
          hash: { name: "SHA-256" },
        },
        false,
        ["verify"],
      );
      cacheSetBounded(
        importedKeyCache,
        keyCacheId,
        { key: cryptoKey, expiresAt: now + JWKS_CACHE_TTL_MS },
        MAX_IMPORTED_KEYS,
      );
    }

    // 3. Verify cryptographic RS256 signature
    const signedData = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const signatureBytes = base64UrlToUint8Array(parts[2]);
    const isValid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      cryptoKey,
      signatureBytes,
      signedData,
    );

    if (!isValid) {
      console.warn("[Clerk Auth] Cryptographic signature verification failed.");
      return { valid: false };
    }

    return { valid: true, userId, email };
  } catch (err: any) {
    console.error(`[Clerk Auth] Token verification error:`, err?.message || err);
    return { valid: false };
  }
}
