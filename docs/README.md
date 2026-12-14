# Documentation

## Start here

- [Repository status](REPOSITORY_STATUS.md): the recreated private repository, clean-history boundary and restored invitations.
- [Licensing scope](../LICENSING.md): MPL-2.0 coverage, upstream exceptions and source-distribution responsibilities.
- [License compatibility review](LICENSE_REVIEW.md): dependency terms and review boundaries.
- [Third-party dependency inventory](THIRD_PARTY_DEPENDENCIES.md): lockfile licenses, bundled notices and Android review coverage.

- [System overview](PROJECT_OVERVIEW.md): production workflows, implemented features and service responsibilities.
- [Production architecture](architecture/README.md): components, data flows and trust boundaries.
- [Integration guides](integrations/README.md): provider setup and runtime boundaries.
- [Integration configuration](integrations/configuration.md): environment templates and service configuration.
- [Repository overview](../README.md): application map and local setup.
- [Application boundaries](../MONOREPO.md): authored source, generated mirrors and build ownership.
- [Working tree](WORKTREE.md): branch responsibilities, retained checkouts and ignored private files.
- [Contributing](../CONTRIBUTING.md): change and validation workflow.
- [Public release review](PUBLIC_RELEASE.md): history, credentials and media release blockers.
- [Publication preparation](PUBLICATION.md): generate, verify and distribute the standalone publication tree.

## Applications and services

| Component | Guide |
| --- | --- |
| Storefront and shared API | [API reference](../API_CONTRACT.md) |
| Ticketing API | [Backbone](../backend/viramayak-backbone/README.md) |
| Staff operations and POS | [Ops](../backend/viramayak-ops/README.md) |
| Sales portal | [Ticket summary](../ticket-summary/README.md) |
| Attendance portal | [Attendance](../apps/viramayak-attendance/README.md) |
| Android admission | [GatePass](../mobile/viramayak-gatepass/README.md) |
| Telemetry | [Observability](../services/viramayak-observability/README.md) |

## Maintenance

- [Deployment tooling](LOCAL_DEPLOYMENT.md)
- [Service retirement record](SERVICE_RETIREMENT.md)
- [Maintenance responses](../MAINTENANCE_MODE.md)
- [Turnstile integration](../TURNSTILE_INTEGRATION.md)
- [Disaster recovery mirror](../DR_SCRIPT_EVALUATION.md)
- [Telegram notifications](../backend/viramayak-backbone/TELEGRAM_NOTIFICATIONS.md)
- [Cache policy](../backend/viramayak-backbone/CACHE_POLICY.md)
- [Search indexing](SEO.md)
- [Homepage asset management](ASSET_MANAGEMENT.md)
- [Brand assets](branding.md)

## Retained source and historical records

[Legacy implementations and original media](../legacy/README.md) preserve earlier website versions and source assets under legacy/.

[Facebook browser issue](facebook-syntax-error-2026-10-18.md), [Backbone release notes](../backend/viramayak-backbone/RELEASE_2026-09-30.md), and [student pass rollout](../backend/viramayak-ops/docs/POS_200_CATEGORY.md) describe past investigations or rollouts. Their checks do not prove current deployment state. Private deployment receipts, customer exports and provider credentials belong outside this repository.
