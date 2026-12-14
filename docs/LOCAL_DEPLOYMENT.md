# Deployment tooling

Use PowerShell 7 from the monorepo root. The deployment entry point supports
the static homepage, Backbone and Ops services. The ticketing storefront source
remains in the repository but is not a deployment target.

```powershell
pwsh -File scripts/deploy-stack.ps1 -Target homepage -Action status
pwsh -File scripts/deploy-stack.ps1 -Target homepage -Action build
pwsh -File scripts/deploy-stack.ps1 -Target homepage -Action deploy
pwsh -File scripts/deploy-stack.ps1 -Target homepage -Action status -Remote
```

Replace `homepage` with `backbone` or `ops` for that service. Each component's
existing `deploy` package script calls this entry point. Deploying one target
does not deploy the others or run database migrations.

## What happens

Build/deploy uses the component's declared Node and package-manager versions,
uses the actual checkout, generates Ops UI bundles where needed, and runs type
checks. Homepage builds only `apps/viramayak-website`; Workers run Wrangler's
dry run before deployment. Worker deployment preserves existing remote vars.

The consolidation is merged into main. Cloudflare Pages Git source was disconnected on 14 December 2026, and the active deployment was verified unchanged. GitHub validation is manual and its remote workflow is disabled. Commits and pushes do not deploy the site. Configure your own target resources and verify runtime secrets before explicitly invoking deployment.

The script records source and artifact SHA-256 fingerprints, Git revision,
dirty file count, timestamps, and the returned Cloudflare deployment/version
ID in ignored `.deploy-state/` files. It stores no credentials or environment
values. Existing `.env` files stay in their original location; no credentials
are copied into staging folders. Required secrets must remain in the workspace
vault and be supplied to their existing runtime configuration.

Uncommitted source may be deployed intentionally. A successful remote deploy
does not commit that source. The receipt distinguishes the two states:

- `gitChanges`: work still to commit, including source already deployed.
- `MATCHES_LAST_RECORDED_DEPLOYMENT`: current deployment inputs match the receipt.
- `SOURCE_CHANGED_SINCE_RECORDED_DEPLOYMENT`: inputs differ from the receipt.
- `UNVERIFIED_HISTORY`: no receipt exists; this does **not** mean undeployed.
- `-Remote`: additionally checks Cloudflare history against the recorded ID.
  Worker history reports the latest traffic allocation. Pages reports the latest
  listed production deployment; after a Pages rollback, also check the live site
  because history alone does not prove which deployment the custom domain serves.
  Without this flag, status does not claim to know which version serves traffic.

Historical manual deployments have no trustworthy source receipt. Do not invent
one or mark all current edits deployed merely because a commit SHA matches.
The first successful deployment through this script establishes a baseline.
Manual deployments and rollbacks must be checked with `status -Remote`.

Ignored `.deploy-*/` staging folders are temporary artifacts and never count as
source changes. Old folders are retained for inspection; no cleanup deletes
source or Git changes. Staff bundles currently tracked by Git remain tracked;
the generator refreshes them before checks and deployment.

If upload fails, the previous production receipt is preserved. If upload succeeds
but its ID cannot be verified, the command reports uncertainty and does not
record a new success. Inspect Cloudflare before retrying in that case.

Source receipts are not proof of runtime health, applied SQL migrations, secret
values, or test coverage. Check service behavior after a production release.
