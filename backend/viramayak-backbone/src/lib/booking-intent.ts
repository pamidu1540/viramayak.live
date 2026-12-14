// SPDX-License-Identifier: MPL-2.0
/** Deterministic, user-scoped IDs allow a lost response to be replayed safely. */
export async function deriveBookingValue(
  purpose: string,
  userId: string,
  requestKey: string,
  secret: string,
): Promise<string> {
  if (!secret) throw new Error("Booking signing key is not configured");
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(JSON.stringify(["booking-intent-v1", purpose, userId, requestKey])),
  );
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export async function bookingRequestHash(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
