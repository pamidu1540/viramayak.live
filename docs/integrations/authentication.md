# Customer and staff authentication

Customers use Clerk sessions. Staff access and gate admission use separate authorization boundaries; a customer login does not grant access to the cockpit, POS or gate registry.

## Customer sessions

The [Astro configuration](../../astro.config.mjs) installs Clerk, customizes sign-in and sign-up, and sets a bounded script-load timeout. [AuthLoadRecovery](../../src/components/AuthLoadRecovery.astro), [AuthPage](../../src/components/AuthPage.astro) and the [loader recovery plugin](../../scripts/clerk-loader-recovery.mjs) provide recovery behavior when Clerk JS or UI assets cannot load.

The frontend obtains a current bearer token for protected requests. [Checkout authentication](../../src/lib/checkout-auth.ts) guards against stalled authentication and account switches. The [storefront routes](../../backend/viramayak-backbone/src/routes/storefront.ts) verify JWTs before returning an account's orders or drafts. Receipt submission also checks an order-specific upload capability or verified owner identity; a reference code is not sufficient authorization.

JWT signature and claim checks are implemented in [crypto.ts](../../backend/viramayak-backbone/src/lib/crypto.ts). Deployment configuration includes `CLERK_JWT_ISSUER`, optional `CLERK_JWT_AUDIENCE`, `CLERK_JWT_ALLOWED_PARTIES`, and `CLERK_SECRET_KEY` for backend operations that need it. The browser uses `PUBLIC_CLERK_PUBLISHABLE_KEY`; backend credentials must never be placed in a `PUBLIC_` variable.

## Staff and gate access

[Access authentication](../../backend/viramayak-ops/src/lib/access-auth.ts) verifies the Access JWT against the configured team and the POS or cockpit audience. Configure `ACCESS_TEAM_DOMAIN`, `ACCESS_POS_AUD` and `ACCESS_COCKPIT_AUD` for the intended applications. Station PINs and signed sessions provide additional controls in Ops and the reporting portal. `PORTAL_STAFF_MAP` supplies optional display mappings without a hardcoded staff directory.

Gate stations use the [gate authentication](../../backend/viramayak-backbone/src/lib/gate-auth.ts) and [registry](../../backend/viramayak-backbone/src/lib/gate-registry.ts) boundaries. The Android app retains station operating state and a local ticket registry; its credentials and signing keystore are private deployment material.

## Setup and verification

Configure an independent Clerk application and authorized frontend origins for a development deployment. Align the publishable key, issuer, audience and browser asset hosts; the existing production hostname references must be reviewed when using another domain. Configure Access policies separately for staff applications and use independent test station credentials.

Run the root authentication, checkout recovery and build-configuration tests, plus backend boundary tests and attendance authorization tests. Verify expired tokens, wrong audiences, account switching, denied staff identities and script-load failures. A `form_identifier_not_found` response is an authentication-flow outcome and must not be interpreted as a successful account lookup or a global platform outage.
