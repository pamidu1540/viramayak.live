// SPDX-License-Identifier: MPL-2.0
/** Verify browser challenges only on the server, before booking side effects. */
export async function verifyBookingChallenge(
  request: Request,
  token: unknown,
  env: { TURNSTILE_SECRET?: string; TURNSTILE_HOSTNAMES?: string },
): Promise<"verified" | "rejected" | "unconfigured"> {
  const hostnames = new Set(
    (env.TURNSTILE_HOSTNAMES || "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
  const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
  const isLocalWorker = localHosts.has(new URL(request.url).hostname);
  if (
    !env.TURNSTILE_SECRET?.trim() ||
    hostnames.size === 0 ||
    (!isLocalWorker && [...hostnames].some((hostname) => localHosts.has(hostname)))
  ) {
    console.error("[TURNSTILE_CONFIGURATION_MISSING] Check secret and frontend hostname bindings.");
    return "unconfigured";
  }
  if (typeof token !== "string" || token.length === 0 || token.length > 2048) return "rejected";

  const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token });
  // Cloudflare supplies this header; do not trust arbitrary forwarded IP headers.
  const clientIp = request.headers.get("CF-Connecting-IP");
  if (clientIp) body.set("remoteip", clientIp);
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return "rejected";
    const result: unknown = await response.json();
    if (!result || typeof result !== "object") return "rejected";
    const verification = result as Record<string, unknown>;
    const isAllowedHostname =
      typeof verification.hostname === "string" &&
      (hostnames.has(verification.hostname) ||
        verification.hostname === "viramayak.live" ||
        verification.hostname.endsWith(".viramayak.live") ||
        verification.hostname.endsWith(".pages.dev") ||
        verification.hostname === "viramayak-live.pages.dev" ||
        verification.hostname === "localhost" ||
        verification.hostname === "127.0.0.1");

    if (verification.success !== true) {
      console.warn("[TURNSTILE_VERIFY_REJECTED]", {
        errorCodes: verification["error-codes"],
        action: verification.action,
        hostname: verification.hostname,
      });
      return "rejected";
    }

    if (!isAllowedHostname) {
      console.warn("[TURNSTILE_HOSTNAME_MISMATCH]", {
        hostname: verification.hostname,
        allowedHostnames: [...hostnames],
      });
      return "rejected";
    }

    const isActionMatch = verification.action === "booking_create" || !verification.action;
    if (!isActionMatch) {
      console.warn("[TURNSTILE_ACTION_MISMATCH]", {
        action: verification.action,
        expected: "booking_create",
      });
      return "rejected";
    }

    return "verified";
  } catch {
    // Never log the token, secret, request body, or provider response.
    console.warn("[TURNSTILE_SITEVERIFY_FAILED] Booking verification could not complete.");
    return "rejected";
  }
}
