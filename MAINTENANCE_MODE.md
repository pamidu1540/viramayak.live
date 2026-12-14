# Temporary ticket portal maintenance

The maintenance switches cover ticket services while leaving the homepage available.

`MAINTENANCE_MODE="true"` enables the supplied 503 image page. Change this variable to `"false"` on each affected service and redeploy to restore its existing UI. The local Wrangler configurations currently enable it for the next deliberate deployment.

| Service | Coverage |
| --- | --- |
| Storefront Pages | `/tickets`, `/tickets/*`, `/ticket`, `/ticket/` |
| Ops Worker | POS/payment portal HTTP routes and APIs, except operational health endpoints |
| Ticket summary Worker | All portal pages and APIs |

The homepage `/`, its static assets, My Tickets, and sign-in/sign-up pages pass through normally. `public/_routes.json` keeps the homepage outside Pages Functions execution and preserves the existing IndexNow function. Backbone API routes are unchanged. Already-open storefront tabs can still call Backbone; this is a UI maintenance switch, not a database or booking write lock. Ops cron/queue processing continues. Cloudflare Access, where configured, still runs before the Ops Worker.

Pages and Workers return an actual HTTP 503, `Retry-After: 300`, and browser/CDN `no-store` headers. Maintenance pages do not load Clerk, Turnstile, analytics, or application scripts. APIs receive JSON with `code: "MAINTENANCE"`. Do not add `noindex` to temporary maintenance responses; 503 instructs search engines to retry.

The original PNG is preserved as `src/assets/maintenance-503.png`. The page embeds it so a portal does not depend on a separate image deployment. Regenerate the frontend assets with `node scripts/generate-maintenance-page.mjs`; to synchronize generated copies in Ops and the summary Worker from the monorepo root, add `--sync-workers`. Each Worker keeps its generated module in its own component directory for independent builds.

Frontend `npm run build` regenerates its page. Use `wrangler pages dev dist` to preview the Pages middleware; Astro's static dev server alone does not execute Pages Functions. Ops/summary preview configurations under `.tools/viramayak-maintenance-preview/` intentionally have no D1/R2/Queue bindings or credentials. Keep them local.

Frontend telemetry reads `PUBLIC_HONEYBADGER_API_KEY` from the build environment. Explicit production builds load the matching `HONEYBADGER_API_KEY` from the workspace vault into the process environment; Pages stores the same value as an encrypted project setting for subsequent builds. Do not restore literal fallback keys in Astro source.

From the monorepo root, run the boundary checks with `node scripts/test-maintenance-stack.cjs`.
