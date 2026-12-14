// SPDX-License-Identifier: MPL-2.0
/** Only anonymous display data belongs here. Booking writes always use live inventory. */
export const PUBLIC_CACHE_POLICY = {
  categories: { path: "/api/tickets/categories", edgeSeconds: 60, browserSeconds: 60 },
  layout: { path: "/api/stadium-base", edgeSeconds: 86400, browserSeconds: 3600 },
  seats: { path: "/api/live-updates", edgeSeconds: 2, browserSeconds: 2 },
} as const;

type PublicCacheContext = {
  request: Request;
  ctx: ExecutionContext;
  CORS_HEADERS: Record<string, string>;
};
type Policy = (typeof PUBLIC_CACHE_POLICY)[keyof typeof PUBLIC_CACHE_POLICY];
const STORED_AT_HEADER = "x-public-cache-stored-at";
// Increment when the public payload schema or inventory source changes.
const CACHE_VERSION = "viramayak-2026-v3";

function bypassRequested(request: Request): boolean {
  const directives = request.headers.get("Cache-Control") || "";
  return (
    /(?:^|,)\s*(?:no-cache|no-store|max-age\s*=\s*0)(?:\s|,|$)/i.test(directives) ||
    /\bno-cache\b/i.test(request.headers.get("Pragma") || "") ||
    new URL(request.url).searchParams.has("_t")
  );
}

export async function cachedPublicResponse(
  context: PublicCacheContext,
  policy: Policy,
  load: () => Promise<Response>,
): Promise<Response> {
  const { request, ctx, CORS_HEADERS } = context;
  const bypass = request.method !== "GET" || bypassRequested(request);
  const keyUrl = new URL(policy.path, request.url);
  keyUrl.searchParams.set("__cache", CACHE_VERSION);
  const key = new Request(keyUrl.toString(), { method: "GET" });
  // Cache failures must not prevent access to authoritative data.
  let cache: Cache | undefined;
  try {
    cache = (caches as CacheStorage & { default: Cache }).default;
  } catch {
    console.warn("[PUBLIC_CACHE_UNAVAILABLE]", policy.path);
  }

  if (!bypass && cache) {
    try {
      const cached = await cache.match(key);
      if (cached) {
        const storedAt = Number(cached.headers.get(STORED_AT_HEADER));
        const elapsed = Date.now() - storedAt;
        const age = Math.ceil(elapsed / 1000);
        if (storedAt > 0 && elapsed >= 0 && elapsed < policy.edgeSeconds * 1000) {
          const headers = new Headers(cached.headers);
          headers.delete(STORED_AT_HEADER);
          headers.set("Age", String(age));
          headers.set("x-cache-lookup", "HIT");
          for (const [name, value] of Object.entries(CORS_HEADERS)) headers.set(name, value);
          return new Response(cached.body, { status: cached.status, headers });
        }
        await cached.body?.cancel();
      }
    } catch {
      console.warn("[PUBLIC_CACHE_READ_FAILED]", policy.path);
    }
  }

  const response = await load();
  // Never cache degraded responses, authorization failures, or cookies.
  if (response.status !== 200 || response.headers.has("Set-Cookie")) return response;
  const headers = new Headers(response.headers);
  headers.set("x-cache-lookup", bypass ? "BYPASS" : "MISS");
  headers.set("Date", new Date().toUTCString());
  headers.set("Age", "0");
  headers.set(
    "Cache-Control",
    bypass
      ? "no-store, no-cache, must-revalidate"
      : `public, max-age=${policy.browserSeconds}, s-maxage=${policy.edgeSeconds}, must-revalidate`,
  );
  headers.set(
    "CDN-Cache-Control",
    bypass ? "no-store" : `public, max-age=${policy.edgeSeconds}, must-revalidate`,
  );
  const outgoing = new Response(response.body, { status: response.status, headers });
  if (!bypass && cache) {
    const copy = outgoing.clone();
    const storedHeaders = new Headers(copy.headers);
    // The body is identical for all origins; CORS is reconstructed for every caller.
    for (const name of [...storedHeaders.keys()]) {
      if (name.toLowerCase().startsWith("access-control-")) storedHeaders.delete(name);
    }
    const vary = (storedHeaders.get("Vary") || "")
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value && value.toLowerCase() !== "origin");
    if (vary.length) storedHeaders.set("Vary", vary.join(", "));
    else storedHeaders.delete("Vary");
    storedHeaders.set(STORED_AT_HEADER, String(Date.now()));
    const stored = new Response(copy.body, { status: copy.status, headers: storedHeaders });
    try {
      ctx.waitUntil(
        cache
          .put(key, stored)
          .catch(() => console.warn("[PUBLIC_CACHE_WRITE_FAILED]", policy.path)),
      );
    } catch {
      console.warn("[PUBLIC_CACHE_WRITE_FAILED]", policy.path);
    }
  }
  return outgoing;
}
