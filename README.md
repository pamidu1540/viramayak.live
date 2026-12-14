# VIRAMAYAK

VIRAMAYAK combines an event website, ticket storefront, staff verification cockpit, category-based POS, digital pass delivery, Android admission app and sales reporting. Built for a live music event, the system integrates Clerk, Turnstile, Gemini OCR, Resend, Telegram, Honeybadger and Datadog on Cloudflare Workers, D1, Durable Objects, R2 and Queues.

The repository preserves the implemented production system and its independent build boundaries after operational service retirement. Read the [system overview](docs/PROJECT_OVERVIEW.md) for workflows, features and links to their implementation.

See [contributors and collaborators](CONTRIBUTORS.md) for the project members, including collaborators whose work is not represented by recorded commits.

## Source structure

| Directory | Purpose |
| --- | --- |
| src, public, functions | Astro storefront and Pages functions |
| apps/viramayak-website | Event homepage |
| apps/viramayak-attendance | Attendance portal |
| backend/viramayak-backbone | Ticketing API and inventory coordination |
| backend/viramayak-ops | Staff operations, POS and order processing |
| services/viramayak-observability | Telemetry collection |
| ticket-summary | Sales reporting portal |
| mobile/viramayak-gatepass | Android admission app |
| migrations | Storefront database migration history |
| scripts, tests | Maintenance tools and regression checks |
| legacy/website, legacy/website-preview | Earlier website implementations retained for reference |
| legacy/media | Original artist and community-project media |

See the [documentation index](docs/README.md), [production architecture](docs/architecture/README.md) and [integration configuration](docs/integrations/configuration.md) for setup, APIs, operations and release review.

## Local development

Use the Node version in .node-version and install dependencies with npm ci. Copy .env.example to a locally ignored environment file or inject configuration from a credential manager. Run npm run dev for the storefront, npm run check for types, npm run lint for source checks, and npm test for regression tests. Each nested application has its own package manifest and build instructions. Root npm run build builds the storefront; root npm run deploy targets the event homepage in apps/viramayak-website.

Production identifiers in deployment examples must be replaced with resources you control. Bank details and support contacts are deployment configuration; leave them unset for a public demo. Never use real customer data in fixtures.

## Publishing and operations

GitHub validation is manual and its remote workflow is disabled. Cloudflare Pages Git source is disconnected. The local public/clean-source branch contains a fresh-history publication candidate with generated neutral media; it has not been published. A source merge does not authorize deployment or repository visibility changes. See [public release review](docs/PUBLIC_RELEASE.md) for privacy limitations, and [source map](MONOREPO.md) for application boundaries.
