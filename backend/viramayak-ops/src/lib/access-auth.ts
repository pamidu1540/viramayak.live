// SPDX-License-Identifier: MPL-2.0
import { verifyClerkJwt } from "./crypto";

/** Verify Cloudflare Access's signed assertion, scoped to the routed staff app. */
export async function verifiedStaffEmail(
  request: Request,
  env: {
    ACCESS_TEAM_DOMAIN?: string;
    ACCESS_COCKPIT_AUD?: string;
    ACCESS_POS_AUD?: string;
  },
): Promise<string | null> {
  const team = env.ACCESS_TEAM_DOMAIN || "";
  const url = new URL(request.url);
  const isLocalHost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (!isLocalHost && !["pos.viramayak.live", "payment.viramayak.live"].includes(url.hostname))
    return null;
  const isPosRequest =
    url.hostname === "pos.viramayak.live" ||
    (isLocalHost &&
      (url.pathname.startsWith("/api/pos/") || url.pathname.startsWith("/api/admin/pos/")));
  const audience = isPosRequest ? env.ACCESS_POS_AUD : env.ACCESS_COCKPIT_AUD;
  const assertion = request.headers.get("CF-Access-Jwt-Assertion") || "";
  if (
    !/^[a-zA-Z0-9-]+\.cloudflareaccess\.com$/.test(team) ||
    !audience ||
    !assertion ||
    assertion.length > 16384
  )
    return null;
  const verified = await verifyClerkJwt(assertion, {
    CLERK_JWT_ISSUER: `https://${team}`,
    CLERK_JWT_AUDIENCE: audience,
    CLERK_JWKS_URL: `https://${team}/cdn-cgi/access/certs`,
  });
  const email = typeof verified.email === "string" ? verified.email.trim().toLowerCase() : "";
  if (!verified.valid || !email || email.length > 254) return null;
  const edgeEmail = request.headers
    .get("cf-access-authenticated-user-email")
    ?.replace(/^"|"$/g, "")
    .trim()
    .toLowerCase();
  return !edgeEmail || edgeEmail === email ? email : null;
}
