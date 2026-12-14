// SPDX-License-Identifier: MPL-2.0
import { constantTimeStringEqual } from "./crypto";
import { buildEdgeContext, reportErrorToHoneybadger } from "./honeybadger";

/** Dedicated gate credentials and an edge-wide, durable failed-PIN limit. */
export async function authenticateGate(
  request: Request,
  env: {
    DB?: D1Database;
    GATE_PIN?: string;
    GATE_PIN_1?: string;
    GATE_PIN_2?: string;
    GATE_PIN_3?: string;
    GATE_PIN_4?: string;
    GATE_SYNC_PIN?: string;
    HONEYBADGER_API_KEY?: string;
    HONEYBADGER_ENVIRONMENT?: string;
  },
  readOnly: boolean,
  ctx?: Pick<ExecutionContext, "waitUntil">,
): Promise<{ status: 200; gateId: string | null } | { status: 401 | 429 | 503 }> {
  const gatePins = [env.GATE_PIN_1, env.GATE_PIN_2, env.GATE_PIN_3, env.GATE_PIN_4];
  const configured = gatePins.filter((pin): pin is string => pin !== undefined);
  const legacyPin = env.GATE_PIN?.trim();
  const syncPin = env.GATE_SYNC_PIN?.trim();
  if (!env.DB || (!configured.length && !legacyPin) ||
    configured.some(pin => !/^\d{6}$/.test(pin) || pin === syncPin) ||
    new Set(configured).size !== configured.length) return { status: 503 };
  const provided = request.headers.get("x-station-pin") || request.headers.get("x-gate-pin") || "";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`gate:${request.headers.get("CF-Connecting-IP") || "unknown"}`),
  );
  const ipKey = Array.from(new Uint8Array(digest), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
  try {
    const locked = await env.DB.prepare(
      "SELECT 1 FROM verifier_pin_attempts WHERE ip_key = ? AND datetime(locked_until) > datetime('now')",
    )
      .bind(ipKey)
      .first();
    if (locked) return { status: 429 };
    if (/^\d{6}$/.test(provided)) {
      const gateIndex = gatePins.findIndex(pin => pin !== undefined && constantTimeStringEqual(provided, pin));
      if (gateIndex !== -1) return { status: 200, gateId: `gate-${gateIndex + 1}` };
    }
    const pins = [configured.length ? undefined : legacyPin, readOnly ? syncPin : undefined].filter(
      (pin): pin is string => !!pin?.trim(),
    );
    if (
      provided &&
      provided.length <= 256 &&
      pins.some((pin) => constantTimeStringEqual(provided, pin.trim()))
    )
      return { status: 200, gateId: null };
    await env.DB.prepare(
      `INSERT INTO verifier_pin_attempts(ip_key, attempt_count, window_started_at, updated_at)
      VALUES (?, 1, datetime('now'), datetime('now')) ON CONFLICT(ip_key) DO UPDATE SET
      attempt_count = CASE WHEN datetime(window_started_at) <= datetime('now','-15 minutes') THEN 1 ELSE attempt_count + 1 END,
      locked_until = CASE WHEN datetime(window_started_at) <= datetime('now','-15 minutes') THEN NULL
        WHEN attempt_count + 1 >= 5 THEN datetime('now','+15 minutes') ELSE locked_until END,
      window_started_at = CASE WHEN datetime(window_started_at) <= datetime('now','-15 minutes') THEN datetime('now') ELSE window_started_at END,
      updated_at = datetime('now')`,
    )
      .bind(ipKey)
      .run();
    return { status: 401 };
  } catch (error) {
    console.error("[GATE_AUTH_STORAGE_UNAVAILABLE]");
    reportErrorToHoneybadger(error, env.HONEYBADGER_API_KEY, ctx,
      buildEdgeContext(request, { action: "gate_auth_storage" }), env.HONEYBADGER_ENVIRONMENT || "production");
    return { status: 503 };
  }
}
