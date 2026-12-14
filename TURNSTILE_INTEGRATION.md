# Storefront Turnstile integration

## Contract

Configure `PUBLIC_TURNSTILE_SITE_KEY` at build time for your own widget. Site keys are public configuration; the matching verification secret belongs on the backend.

Checkout renders an explicit widget on confirmation, using action `booking_create`. It submits the single-use token as `cf-turnstile-response` in the existing JSON request to `POST /api/order/create` (alias `/api/orders/create`). The widget resets after each attempt, including network failures. Retrying an already-created order's receipt upload uses its existing authenticated upload flow; it does not create another reservation or redeem the same Turnstile token again.

Backbone performs Siteverify after Clerk authentication and payload validation, before inventory mutations or order creation. It requires `success === true`, action `booking_create`, and an exact hostname in `TURNSTILE_HOSTNAMES`. Network failures, malformed responses, expired or replayed tokens, and mismatched actions or hosts fail closed. Booking idempotency remains independent of the token; retrying creation requires a fresh token.

## Bindings and rollout

| Destination                   | Configuration                                            |
| ----------------------------- | -------------------------------------------------------- |
| Frontend build                | `PUBLIC_TURNSTILE_SITE_KEY=0x4AAAAAAFKVZ-0s3tDP56Q9`     |
| Worker                        | `viramayak-backbone`, default production environment     |
| Worker configuration          | `backend/viramayak-backbone/wrangler.jsonc` |
| Worker secret                 | `TURNSTILE_SECRET`                                       |
| Production hostnames          | `viramayak.live,www.viramayak.live`                      |
| Encrypted workspace vault key | `TURNSTILE_SECRET`                                       |

Recover the matching widget secret through the approved existing-widget flow and store it in the encrypted workspace vault and Worker binding. Never put it in frontend environment variables, committed files, CLI arguments, or logs. Recovery requires an explicitly approved Wrangler executable outside the project and a confirmed write manifest before retrieval. Preserve the existing widget's clearance level and domains.

Configure and validate the secret first. Deploy the frontend containing the widget before backend enforcement, so the deployed frontend can provide tokens when enforcement becomes active. **Do not deploy the backend without the secret:** unconfigured verification returns `503 VERIFICATION_UNAVAILABLE`. Invalid challenges return `403 VERIFICATION_FAILED`.

Shared D1 migrations 0015 and 0016 were applied on 2026-09-30. The storefront was published before Backbone enforcement. Both Workers were deployed with the new recovery flow. See Backbone `RELEASE_2026-09-30.md` for operational recovery and manual follow-ups.

## Local development

Use separate development configuration and Cloudflare's documented testing keys for a disposable local environment. The local Worker may use `TURNSTILE_HOSTNAMES=localhost,127.0.0.1`. Production rejects hostname configuration containing local hosts. Consume secrets from the workspace vault through environment-based Wrangler configuration; do not write secrets to repository files.

If a Content Security Policy is added, allow `https://challenges.cloudflare.com` in `script-src` and `frame-src`, following Cloudflare's CSP guidance. Do not proxy or cache the Turnstile script.

## Deployment verification

Validate a fresh challenge through the destination backend, then confirm replay, missing tokens, wrong actions or hostnames, and network failures cannot mutate inventory. Use a disposable environment or an authorized booking. Build checks alone do not establish successful browser verification.

References: [existing-widget setup instructions](https://developers.cloudflare.com/turnstile/spin/prompt.md), [server-side validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/), [testing keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/).
