// SPDX-License-Identifier: MPL-2.0
const WINDOW_SECONDS = 15 * 60;
const SOURCE_LIMIT = 5;
const GLOBAL_LIMIT = 100;
const encoder = new TextEncoder();

// Namespaced keys share the existing durable attempt store without colliding
// with Cockpit/POS lockouts. HMAC avoids retaining visitors' IP addresses.
export async function claimPinAttempt(request, env, key) {
  if (!env.DB) throw new Error("PIN attempt store unavailable");
  const source =
    env.PORTAL_LOCAL_PREVIEW === true ? "loopback" : request.headers.get("CF-Connecting-IP");
  if (!source || source.length > 64) throw new Error("Trusted request source unavailable");
  const digest = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, encoder.encode(`attendance-source:${source}`)),
  );
  const sourceKey = `attendance:v1:source:${Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  const now = new Date().toISOString();
  const cutoff = new Date(Date.now() - WINDOW_SECONDS * 1000).toISOString();
  const sql = `INSERT INTO verifier_pin_attempts (ip_key, attempt_count, window_started_at, locked_until, updated_at)
    VALUES (?1, 1, ?2, NULL, ?2)
    ON CONFLICT(ip_key) DO UPDATE SET
      attempt_count = CASE WHEN datetime(window_started_at) <= datetime(?3) THEN 1
        ELSE min(attempt_count + 1, ?4 + 1) END,
      window_started_at = CASE WHEN datetime(window_started_at) <= datetime(?3) THEN ?2 ELSE window_started_at END,
      locked_until = NULL, updated_at = ?2
    RETURNING attempt_count, window_started_at`;
  // Both admissions happen in one D1 transaction before any PIN comparison.
  // Concurrent isolates therefore cannot each admit the same final attempt.
  const results = await env.DB.batch([
    env.DB.prepare(sql).bind(sourceKey, now, cutoff, SOURCE_LIMIT),
    env.DB.prepare(
      sql.replace(
        "VALUES (?1, 1, ?2, NULL, ?2)",
        "SELECT ?1, 1, ?2, NULL, ?2 WHERE EXISTS (SELECT 1 FROM verifier_pin_attempts WHERE ip_key = ?5 AND attempt_count <= ?6)",
      ),
    ).bind("attendance:v1:global", now, cutoff, GLOBAL_LIMIT, sourceKey, SOURCE_LIMIT),
  ]);
  let retryAfter = 0;
  for (const [index, limit] of [SOURCE_LIMIT, GLOBAL_LIMIT].entries()) {
    const row = results[index]?.results?.[0];
    // A blocked source cannot spend the aggregate budget by sending more requests.
    if (index === 1 && !row && retryAfter > 0) continue;
    if (
      !row ||
      !Number.isSafeInteger(row.attempt_count) ||
      !Number.isFinite(Date.parse(row.window_started_at))
    ) {
      throw new Error("PIN attempt admission failed");
    }
    if (row.attempt_count > limit)
      retryAfter = Math.max(
        retryAfter,
        Math.max(
          1,
          Math.ceil(
            (Date.parse(row.window_started_at) + WINDOW_SECONDS * 1000 - Date.now()) / 1000,
          ),
        ),
      );
  }
  return { allowed: retryAfter === 0, retryAfter, sourceKey };
}

export async function resetSourceAttempts(env, sourceKey) {
  await env.DB.prepare("DELETE FROM verifier_pin_attempts WHERE ip_key = ?").bind(sourceKey).run();
}
