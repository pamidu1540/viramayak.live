// SPDX-License-Identifier: MPL-2.0
const encoder = new TextEncoder();
const SIGNATURE_HEADER = "X-Vir-In-Internal-Signature";
const TIMESTAMP_HEADER = "X-Vir-In-Internal-Timestamp";
const NONCE_HEADER = "X-Vir-In-Internal-Nonce";

export async function createInventoryDoRequest(
  path: string,
  payload: unknown,
  secret: string,
): Promise<Request> {
  if (!secret?.trim()) throw new Error("Inventory service authorization is unavailable.");
  const body = JSON.stringify(payload);
  const timestamp = String(Date.now());
  const nonce = crypto.randomUUID();
  const canonical = `viramayak-inventory-v1\n${path}\n${timestamp}\n${nonce}\n${body}`;
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret.trim()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(canonical)));
  const hex = Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return new Request(`https://event-inventory${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [SIGNATURE_HEADER]: hex,
      [TIMESTAMP_HEADER]: timestamp,
      [NONCE_HEADER]: nonce,
    },
    body,
  });
}

export async function verifyInventoryDoRequest(
  request: Request,
  secret: string,
): Promise<{ valid: boolean; payload?: Record<string, unknown>; nonce?: string }> {
  const path = new URL(request.url).pathname;
  const timestamp = request.headers.get(TIMESTAMP_HEADER) || "";
  const nonce = request.headers.get(NONCE_HEADER) || "";
  const signature = request.headers.get(SIGNATURE_HEADER) || "";
  if (!secret?.trim() || !/^\d{13}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp)) > 30_000 ||
      !/^[0-9a-f-]{36}$/i.test(nonce) || !/^[0-9a-f]{64}$/i.test(signature)) return { valid: false };
  const body = await request.text();
  let payload: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { valid: false };
    payload = parsed as Record<string, unknown>;
  } catch { return { valid: false }; }
  const canonical = `viramayak-inventory-v1\n${path}\n${timestamp}\n${nonce}\n${body}`;
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret.trim()), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const bytes = Uint8Array.from(signature.match(/.{2}/g) || [], (part) => parseInt(part, 16));
  const valid = await crypto.subtle.verify("HMAC", key, bytes, encoder.encode(canonical));
  return valid ? { valid, payload, nonce } : { valid: false };
}
