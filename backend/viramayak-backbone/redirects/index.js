// SPDX-License-Identifier: MPL-2.0
// Exact host routes only: never intercept the POS, payment or ticket API hosts.
const aliases = new Set([
  "www.viramayak.live",
  "m.viramayak.live",
  "tickets.viramayak.live",
]);

export default {
  fetch(request) {
    const target = new URL(request.url);
    const sourceHost = target.hostname;
    if (!aliases.has(sourceHost)) {
      return new Response("Not found", { status: 404 });
    }

    target.protocol = "https:";
    target.hostname = "viramayak.live";
    target.port = "";
    // The plural ticket alias should open the actual ticket storefront.
    if (sourceHost === "tickets.viramayak.live" && target.pathname === "/") {
      target.pathname = "/tickets/";
    }
    const status = request.method === "GET" || request.method === "HEAD" ? 301 : 308;
    // Avoid recording query strings, customer details or request bodies.
    console.log(JSON.stringify({ event: "CANONICAL_REDIRECT", sourceHost, status }));
    return new Response(null, {
      status,
      headers: {
        Location: target.href,
        "Cache-Control": "public, max-age=300",
      },
    });
  },
};
