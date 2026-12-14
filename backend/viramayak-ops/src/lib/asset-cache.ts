// SPDX-License-Identifier: MPL-2.0
/** Cache only immutable, non-personal JS/CSS in the browser after normal host/Access routing. */
export function staffAssetResponse(
  request: Request,
  content: string,
  version: string,
  contentType: string,
  extraHeaders: Record<string, string>,
): Response {
  const versionMatches = new URL(request.url).searchParams.get("v") === version;
  const etag = `"${version}"`;
  const headers = new Headers({
    ...extraHeaders,
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
    "CDN-Cache-Control": "no-store",
    "Cache-Control": versionMatches ? "private, max-age=31536000, immutable" : "private, no-cache",
    ETag: etag,
    Date: new Date().toUTCString(),
  });
  // GET uses weak comparison, including a list of validators and the wildcard.
  const unchanged = (request.headers.get("If-None-Match") || "")
    .split(",")
    .some((value) => value.trim() === "*" || value.trim().replace(/^W\//, "") === etag);
  return new Response(unchanged ? null : content, { status: unchanged ? 304 : 200, headers });
}
