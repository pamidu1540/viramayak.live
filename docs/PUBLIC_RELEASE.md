# Public release review

This preparation record describes the private authoring archive and its original publication candidate. The recreated public repository contains the reviewed clean source, without importing the archive's private branches or original media. See [repository status](REPOSITORY_STATUS.md) for the current publication state; references to an existing private repository below describe the earlier preparation stage.

Reviewed on 14 December 2026 using three source review agents and an integration pass. The consolidation branch is merged while retaining application build boundaries and existing storefront edits.

## Source changes

Bank account details, support contacts and staff mappings are deployment settings. Public examples contain synthetic identities. Production resource identifiers in service configurations are placeholders. Organizer cards and identified portraits, release APKs and checksums, obsolete assessments and private deployment receipts were removed from the source tree; removed artifacts are archived outside the repository. Decorative source headings were rewritten as purpose-oriented comments without altering generated notices.

The root README maps the application boundaries. Legacy website sources and original media are organized under legacy/, and historical SQL migrations remain under their owning components. Environment files, keys, databases, backups, logs and release binaries are ignored.

## Verification

The initial full inventory contains 823 files: 441 text files and 382 binary assets. Source checks found no matches for the high-confidence credential signatures checked. A history scan covered 1,305 reachable blobs smaller than 5 MiB and found nine historical personal-data matches. These scans are evidence with limited pattern coverage, not a guarantee that all secrets or personal information have been detected.

Type checking passes. Lint reports warnings but no errors. Receipt recovery, checkout, sales summary, portal loading/UI, attendance authorization, and backend boundary/notification checks were exercised. The deployment-status regression fixture now follows the monorepo paths. The initial combined runner stalled; the current full npm test run passes the root regression tests and sales summary suite, including publication preparation regressions. The separate test:maintenance command passes the local HTTP maintenance boundary checks.

Run `npm run review:public` for the configured current-source credential/artifact checks. Add `-- --json` for the full inventory. This command excludes Git history and binary contents.

## Publication branch

The local `public/clean-source` branch was prepared as a single fresh-history commit from the reviewed source tree. It has not been published. Existing remote branches and tags still expose the older history if the existing repository becomes public. Further cleanup must refresh the publication candidate before distribution.

The private main tree retains the four original souvenir PDF copies as historical project material. Publication preparation replaces those copies with an explicitly synthetic one-page PDF. Neutral replacements also cover other original raster/vector media, videos and embedded image data. Paths remain available to the application; licensed fonts and build tooling retain their notices.

After reviewing and committing changes on `main`, run `npm run prepare:publication`. The tool requires a clean source checkout, rejects configured credential findings and an unexpected PDF inventory, and creates one parentless commit on the local `public/clean-source` branch. It replaces the reviewed image, video and PDF files and encoded inline image data, while retaining licensed fonts and build tooling. It uses a temporary Git index and leaves the main branch, source files and normal index untouched. It performs no push or repository visibility change.

Verify the candidate with `git rev-list --count public/clean-source` (one commit) and `git diff --name-status main public/clean-source` (media substitutions, inline image replacements and publication status documentation). Application features remain in source; publication media is deliberately synthetic. Original event media stays private. Publishing this branch alongside existing historical branches in the same repository does not make those older branches safe to expose.

## Required before changing repository visibility

- Remove private data from all published branches and tags, or publish a reviewed tree with fresh history. Current source cleanup does not remove older Git objects. A remote history replacement needs explicit approval and coordination with existing clones.
- Complete provider-side rotation of any historically exposed credentials as an operational follow-up. The publication verifier separately checks that credentials and private history are absent from the shareable candidate; it does not certify provider account security.
- Distribute the generated publication media rather than private original event assets. Review rights and personal information before reintroducing any original. See THIRD_PARTY_NOTICES.md for retained licensed binaries.
- Confirm deployment contact/account settings privately before any future deployment. Blank settings deliberately hide unavailable details.

The existing repository remains private because its other branches retain private history. The standalone verified publication candidate is the shareable tree. GitHub validation is manual and its existing remote workflow is disabled. Cloudflare Pages Git source was disconnected and the active deployment identifier was verified unchanged.
