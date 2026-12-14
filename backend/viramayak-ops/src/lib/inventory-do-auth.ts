// SPDX-License-Identifier: MPL-2.0
const encoder = new TextEncoder();

export async function createInventoryDoRequest(path: string, payload: unknown, secret: string): Promise<Request> {
  if (!secret?.trim()) throw new Error("Inventory authorization is unavailable.");
  const body = JSON.stringify(payload);
  const timestamp = String(Date.now());
  const nonce = crypto.randomUUID();
  const canonical = `viramayak-inventory-v1\n${path}\n${timestamp}\n${nonce}\n${body}`;
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret.trim()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(canonical)));
  const hex = Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return new Request(`https://event-inventory${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Vir-In-Internal-Signature": hex,
      "X-Vir-In-Internal-Timestamp": timestamp,
      "X-Vir-In-Internal-Nonce": nonce,
    },
    body,
  });
}

export async function releaseInventoryCategoryHold(
  namespace: DurableObjectNamespace | undefined,
  secret: string,
  ownerId: string,
  referenceCode: string,
): Promise<void> {
  if (!namespace) return;
  const stub = namespace.get(namespace.idFromName("viramayak-2026"));
  const response = await stub.fetch(await createInventoryDoRequest(
    "/category-hold/release", { ownerId, referenceCode }, secret,
  ));
  if (!response.ok) throw new Error("Inventory hold release was not accepted.");
}
