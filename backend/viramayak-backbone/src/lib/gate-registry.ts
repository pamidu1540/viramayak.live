// SPDX-License-Identifier: MPL-2.0
// Immutable, bounded snapshots prevent pages from mixing different inventories.
// The existing gate PIN authentication runs before this helper is called.
export async function gateRegistryPage(db: D1Database, bucket: R2Bucket, url: URL) {
  const pageSize = 250;
  const ttl = 30 * 60 * 1000;
  const requested = url.searchParams.get("snapshot");
  const page = Number(url.searchParams.get("page") || "0");
  if (!Number.isInteger(page) || page < 0 || page > 40 || (!requested && page !== 0))
    return { status: 400, body: { error: "Invalid registry page." } };
  if (requested && !/^[0-9a-f-]{36}$/.test(requested))
    return { status: 400, body: { error: "Invalid registry snapshot." } };
  let snapshot: { id: string; generatedAt: number; tickets: unknown[] };
  if (requested) {
    const object = await bucket.get(`gate-registry/${requested}.json`);
    if (!object || object.size > 8 * 1024 * 1024)
      return { status: 410, body: { error: "Registry expired. Start a fresh download." } };
    snapshot = await object.json();
    if (
      snapshot.id !== requested ||
      !Array.isArray(snapshot.tickets) ||
      snapshot.tickets.length > 10000 ||
      !Number.isSafeInteger(snapshot.generatedAt) ||
      snapshot.generatedAt > Date.now() ||
      Date.now() - snapshot.generatedAt >= ttl
    )
      return { status: 410, body: { error: "Registry expired. Start a fresh download." } };
  } else {
    const generatedAt = Date.now();
    const { results } = await db
      .prepare(
        `
      SELECT t.id, t.ticket_token, t.hmac_signature, t.is_used, t.used_at,
        t.checked_in_by, t.attendee_name, t.category_id,
        o.reference_code, o.attendee_name AS order_attendee_name
      FROM issued_tickets t JOIN orders o ON o.id=t.order_id
      WHERE o.status='APPROVED' ORDER BY t.id LIMIT 10001
    `,
      )
      .all<Record<string, any>>();
    if (results.length > 10000)
      return { status: 503, body: { error: "Registry exceeds this release's download capacity." } };
    snapshot = {
      id: crypto.randomUUID(),
      generatedAt,
      tickets: results.map((t) => ({
        ticketId: t.id,
        token: t.ticket_token,
        qrPayload: JSON.stringify({
          id: t.id,
          t: t.ticket_token,
          s: t.hmac_signature,
          o: t.reference_code,
        }),
        referenceCode: t.reference_code,
        attendeeName: t.attendee_name || t.order_attendee_name || "Guest",
        ticketCategory: t.category_id,
        isScanned: Boolean(t.is_used),
        scannedAt: t.used_at || null,
        scannedGate: t.checked_in_by || null,
      })),
    };
    const serialized = JSON.stringify(snapshot);
    if (new TextEncoder().encode(serialized).length > 8 * 1024 * 1024)
      return { status: 503, body: { error: "Registry exceeds this release's download capacity." } };
    await bucket.put(`gate-registry/${snapshot.id}.json`, serialized, {
      httpMetadata: { contentType: "application/json", cacheControl: "private, no-store" },
      customMetadata: { expiresAt: String(generatedAt + ttl) },
    });
    // Bounded cleanup of old private snapshots. Expired snapshots cannot be read.
    const old = await bucket.list({
      prefix: "gate-registry/",
      limit: 100,
      include: ["customMetadata"],
    });
    const expired = old.objects
      .filter((o) => Number(o.customMetadata?.expiresAt) < generatedAt)
      .map((o) => o.key);
    if (expired.length) await bucket.delete(expired);
  }
  const pageCount = Math.max(1, Math.ceil(snapshot.tickets.length / pageSize));
  if (page >= pageCount) return { status: 400, body: { error: "Registry page out of range." } };
  const payload = JSON.stringify(snapshot.tickets.slice(page * pageSize, (page + 1) * pageSize));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return {
    status: 200,
    body: {
      version: 2,
      snapshotId: snapshot.id,
      generatedAt: snapshot.generatedAt,
      total: snapshot.tickets.length,
      page,
      pageCount,
      payload,
      sha256,
    },
  };
}
