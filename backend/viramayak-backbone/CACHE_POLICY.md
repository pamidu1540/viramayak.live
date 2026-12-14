# VIRAMAYAK cache policy

Updated 2026-10-03. This describes the local implementation; production changes require deploying the corresponding projects.

## HTTP caches

| Resource | Browser policy | Shared cache policy |
| --- | --- | --- |
| `/api/tickets/categories`, `/api/categories` | Public, 60 seconds | Explicit Workers Cache API, 60 seconds |
| `/api/stadium-base` | Public, 1 hour | Explicit Workers Cache API, 24 hours |
| `/api/live-updates` | Public, 2 seconds | Explicit Workers Cache API, 2 seconds |
| Orders, user tickets, gate registry, staff sessions and staff APIs | Private, no-store | No-store |
| Customer/POS PDFs and R2 payment evidence | Private, no-store | No-store |
| POS/cockpit JS and CSS with current `?v=<SHA256>` | Private, immutable, 1 year | No-store |
| Staff assets without the current version | Private, revalidate every use; ETag permits 304 | No-store |
| POS/cockpit HTML | No-store | No-store |
| Pages `/_astro/*` | Public, immutable, 1 year | Pages static delivery |
| Pages `/`, `/tickets`, `/tickets/` | Public, revalidate every use | Pages static delivery |
| Pages `/assets/*`, favicons | Public, 1 hour, must-revalidate | Pages static delivery |
| Pages robots and sitemap | Public, 5 minutes, must-revalidate | Pages static delivery |
| Pages My Tickets, print, sign-in and sign-up shells | Private, no-store | No-store |
| CORS preflight | Dedicated browser preflight cache, 10 minutes | HTTP no-store |

`src/lib/public-cache.ts` serves only the three public display endpoints above. It normalizes irrelevant query parameters and category aliases, namespaces keys with the event/schema version, reports cache age, reconstructs CORS for each caller, and catches asynchronous cache failures. Only successful responses without cookies enter the cache. Errors and missing bindings remain uncached.

`Cache-Control: no-cache`, `no-store`, `max-age=0`, `Pragma: no-cache`, and an `_t` query parameter bypass public cache reads and writes. These responses carry no-store. Hold/release/booking routes never use the display cache.

Category values can lag D1 by up to 60 seconds; seat snapshots can lag inventory by up to 2 seconds before client refresh timing is added. Prices, capacity, seat ownership and booking acceptance are checked against authoritative data during writes. Cached displays cannot grant reservations or admissions. `/api/live-updates` remains a complete list of non-available seats, not an incremental stream: clients must clear absent seats back to available.

The former category policy advertised a 300-second shared TTL plus stale-while-revalidate without explicit Cache API storage. The replacement uses an explicit 60-second cache and does not serve expired snapshots. [Cloudflare Cache API storage is local to each data center and does not implement stale-while-revalidate](https://developers.cloudflare.com/workers/runtime-apis/cache/). Cache hits reduce D1 and Durable Object work; requests reaching a Worker still count toward [Worker request usage](https://developers.cloudflare.com/workers/platform/pricing/).

## Client refresh intervals

- Storefront seats: 5 seconds active, 15 seconds after 30 seconds without interaction. Hidden tabs skip background reads. Initial and action-triggered fresh reads are retained.
- Storefront categories: 60 seconds only while the section and tab are visible.
- POS, cockpit and My Tickets intervals are unchanged. POS's existing fresh-read bypass remains intact.

## Staff asset versions

Ops sync scripts calculate SHA256 from the exact JS/CSS bytes. HTML renderers insert those versions into asset URLs. Only a matching version gets immutable browser caching; missing/older versions serve current bytes with revalidation required. ETags permit conditional GET without downloading unchanged content.

Decoded templates, JS and CSS are memoized per isolate. Only immutable source content is retained: staff identity, runtime configuration and CSP nonces are applied per request. Existing Access and API session checks are retained; no shared staff cache is added.

Run `node scripts/build-ui.cjs` in Ops after source/style changes. It regenerates the bundles and checks that all six embedded artifacts match their sources. Do not edit generated Base64 files manually.

## Other caches reviewed

- Clerk and Cloudflare Access public signing keys have bounded, expiring in-memory caches. Signatures, claims and station sessions are verified per request.
- Android Room holds the offline gate registry and admission outbox. The existing registry freshness limit is 30 minutes. Invalid sync data cannot replace the usable registry or advance its timestamp. No OkHttp disk cache is added; pending admissions are retained.
- Apps Script uses a 600-second Script Cache for row lookup and replay protection. Cached row indices are checked against the requested key. Persistent event records remain the recovery/idempotency authority. This change does not require a new Apps Script deployment.
- D1, inventory, task outbox and Google Sheets are persistence/recovery layers. HTTP expiry must never modify or delete their records.

## Rollout and invalidation

1. Build/type-check and deploy Backbone, Ops and Pages. The Pages release includes the existing storefront polling changes and `_headers`.
2. The new public key namespace avoids old Cache API entries. Increment `CACHE_VERSION` when layout/schema/source changes. Stable layout URLs can persist in browsers for one hour; use a client URL revision for an immediate layout replacement.
3. Staff hashes change automatically with asset bytes. No-store HTML loads current URLs; already open tabs retain their loaded code until refreshed.
4. Source changes cannot erase existing browser copies or external dashboard rules. Old receipt responses may retain the former one-hour browser TTL; previously cached categories may retain the former shared TTL until expiry. Inspect live headers/rules at rollout and purge old shared entries if required.
5. Pages `_headers` applies to static responses only. Workers set their own headers. Avoid rules that force shared caching of APIs, account pages or staff hosts. [Overlapping Pages header rules combine values](https://developers.cloudflare.com/pages/configuration/headers/), so cache rules here use separate paths.

Local checks: Backbone/Ops TypeScript and targeted ESLint, storefront Astro/type checks and production build, and Ops UI build with artifact parity guards. Real-browser caching, deployed headers and dashboard overrides remain production validation work. No production order/database mutation or automated test suite was run for this task.
