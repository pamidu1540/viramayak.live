# Turnstile, search discovery and browser delivery

## Booking verification

The browser obtains a Turnstile response for booking creation. The [server adapter](../../backend/viramayak-backbone/src/lib/turnstile.ts) validates it before order creation, including the expected action and allowed hostname configuration. The browser uses `PUBLIC_TURNSTILE_SITE_KEY`; the server uses `TURNSTILE_SECRET` and `TURNSTILE_HOSTNAMES`. See the [integration guide](../../TURNSTILE_INTEGRATION.md) for implementation details and test boundaries.

Configure a development widget and matching backend hostnames. Exercise missing, expired and invalid responses without bypassing server validation. Turnstile supplements customer authentication and order authorization; it does not grant either.

## Search and social metadata

The [shared layout](../../src/layouts/Layout.astro) supplies page titles, descriptions, canonical URLs, social image metadata and site icons. The [robots file](../../public/robots.txt) and [sitemap](../../public/sitemap.xml) describe public crawlable routes. Private account and ticket routes require their own indexing policy; listing a route in a sitemap does not make protected data public.

The [IndexNow function](../../functions/indexnow-key.txt.ts) exposes the verification key through the `INDEXNOW_KEY` binding. The [submission tool](../../scripts/submit-indexnow.mjs) compares the live verification endpoint and sitemap against local URLs before submitting. It rejects a mismatched key or sitemap. Run submission only after an explicitly approved deployment; it performs an external write.

Search engines can retain old titles, favicons and parked-domain content until recrawling. Source metadata, successful sitemap processing, index inclusion and keyword ranking are different observations. This repository cannot guarantee ranking or force a specific search snippet.

## Assets and caching

The event site includes responsive imagery, background video variants, venue-layout artwork and an interactive souvenir viewer. [Asset management](../ASSET_MANAGEMENT.md) describes the source and generated copies. [Headers](../../public/_headers), [public API cache helpers](../../backend/viramayak-backbone/src/lib/public-cache.ts) and [staff asset caching](../../backend/viramayak-ops/src/lib/asset-cache.ts) define separate delivery policies for public assets and operational responses.

Validate mobile video quality, typography, browser refresh recovery, canonical URLs, sitemap responses, favicon dimensions and asset paths after a build. A cached successful HTML response does not prove its referenced media or authentication assets are still available. Generated bundles and source assets must remain synchronized when changing paths or content.
