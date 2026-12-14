// SPDX-License-Identifier: MPL-2.0
import { generateCsprngId } from "./crypto";

const encoder = new TextEncoder();

async function signingKey(secret: string): Promise<CryptoKey> {
  if (!secret?.trim()) throw new Error("Seat hold signing key is not configured");
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/** Separate domain from ticket signatures; the token is bound to one Clerk user. */
export async function issueSeatHoldToken(userId: string, secret: string): Promise<string> {
  const payload = btoa(
    JSON.stringify({ u: userId, n: generateCsprngId("h", 8), e: Date.now() + 24 * 60 * 60 * 1000 }),
  )
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  const data = `sh1.${payload}`;
  const signature = await crypto.subtle.sign(
    "HMAC",
    await signingKey(secret),
    encoder.encode(data),
  );
  return `${data}.${Array.from(new Uint8Array(signature), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export async function ownsSeatHold(
  token: unknown,
  userId: string,
  secret: string,
): Promise<boolean> {
  if (typeof token !== "string" || token.length > 256) return false;
  const match = /^sh1\.([A-Za-z0-9_-]+)\.([a-f0-9]{64})$/.exec(token);
  if (!match) return false;
  try {
    const bytes = Uint8Array.from(match[2].match(/../g)!, (byte) => parseInt(byte, 16));
    const valid = await crypto.subtle.verify(
      "HMAC",
      await signingKey(secret),
      bytes,
      encoder.encode(`sh1.${match[1]}`),
    );
    if (!valid) return false;
    const payload = JSON.parse(atob(match[1].replace(/-/g, "+").replace(/_/g, "/")));
    return payload.u === userId && Number.isSafeInteger(payload.e) && payload.e > Date.now();
  } catch {
    return false;
  }
}
