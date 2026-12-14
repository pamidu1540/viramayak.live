# Source checkout and working files

Use one active checkout for regular work. Each application retains its own manifest and deployment configuration; the [source map](../MONOREPO.md) identifies ownership and the [documentation index](README.md) links its guides.

## Git branches

- `main` preserves the consolidated production source and its private engineering history.
- `public/clean-source` is a local publication candidate created from committed `main` with fresh history and neutral media. Refresh it after source changes using the documented preparation tool. Creating the branch does not publish it or change repository visibility.
- `monorepo/consolidation` records the import provenance. It is already merged into `main`; it is not an independent current source of truth.

The temporary publication-review checkout was retired after its merge. Older detached working copies containing unfinished changes and a consolidation checkout containing private local material were retained. They are not publication inputs and should not be uploaded as archives. Inspect their work and private files before any later removal.

## Directory ownership

Active applications live under the root storefront, `apps/`, `backend/`, `services/`, `ticket-summary/` and `mobile/`. `legacy/` preserves earlier website implementations and original media without changing their content. Historical SQL migrations remain with their owning service.

Dependencies, build output, `.astro`, Wrangler state, preview exports, deployment receipts and local editor configuration are ignored working files. They are not the authored source and may contain environment-specific or private content. Git's clean status does not certify those ignored files as safe to share.

Keep credentials in the approved secret store and inject them into the intended process or deployment. Preserve device signing material outside Git. Never distribute an entire local checkout directory; review the committed publication tree instead.

## Routine checks

Run `git status --short`, the relevant package checks, and `npm run review:public` before committing. The source reviewer reports paths and categories without printing matching credential values. Use `git worktree list` to identify linked checkouts; do not remove an unfamiliar worktree or detach shared dependency links without checking their targets and working changes.

See [public release review](PUBLIC_RELEASE.md) for the remaining history, provider-rotation and media distribution checks.
