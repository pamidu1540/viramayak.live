<div align="center">

![VIRAMAYAK — event website, ticketing and gate operations](docs/assets/readme-banner.svg)

**A production-built platform for the journey from event discovery to admission at the gate.**

![Astro](https://img.shields.io/badge/Astro-Web_platform-E05A35?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-Application_logic-3178C6?style=flat-square)
![Cloudflare](https://img.shields.io/badge/Cloudflare-Edge_infrastructure-F38020?style=flat-square)
![Kotlin](https://img.shields.io/badge/Kotlin-Android_admission-7F52FF?style=flat-square)
[![License: MPL-2.0](https://img.shields.io/badge/License-MPL--2.0-596A73?style=flat-square)](LICENSE)

[Event website](https://viramayak.live) · [System overview](docs/PROJECT_OVERVIEW.md) · [Architecture](docs/architecture/README.md) · [Documentation](docs/README.md)

</div>

Built as a team project for the VIRAMAYAK music event, the platform brings together an event website, ticket storefront, verification cockpit, box-office POS, digital ticket delivery, Android admission app, and reporting portals. It supports the practical work around the event: reviewing payments, coordinating ticket capacity, delivering passes, operating gates, and reconciling sales.

The system combines **Astro and TypeScript**, **Cloudflare Workers and storage services**, and **Kotlin with Jetpack Compose**. Clerk, Turnstile, Gemini, Resend, Telegram, Honeybadger, and Datadog support authentication, receipt assistance, communication, and observability.

> **Repository context:** this public repository preserves the production source after operational service retirement and includes neutral demonstration media. The event homepage remains available; publishing the source does not reactivate ticketing or staff services. See [repository status](docs/REPOSITORY_STATUS.md) and the [retirement record](docs/SERVICE_RETIREMENT.md).

## Contents

- [Platform](#platform)
- [Capabilities](#capabilities)
- [Order-to-admission workflow](#order-to-admission-workflow)
- [Architecture](#architecture)
- [Technology and integrations](#technology-and-integrations)
- [Repository structure](#repository-structure)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Verification](#verification)
- [Operations and recovery](#operations-and-recovery)
- [Security and privacy](#security-and-privacy)
- [Project scope](#project-scope)
- [Documentation](#documentation)
- [Contributing and project members](#contributing-and-project-members)
- [License and third-party materials](#license-and-third-party-materials)

## Platform

| Component | What it provides |
| --- | --- |
| **Event website** | Event information, artist presentation, responsive galleries, background video, and souvenir viewing. |
| **Ticket storefront** | Customer authentication, category and quantity selection, recoverable checkout, receipt upload, and ticket access. |
| **Verification cockpit** | Staff receipt inspection, OCR assistance, review locks, approval and rejection workflows, and order activity. |
| **Box-office POS** | Staff-authorized category sales, ticket issuance, payment-method recording, and activity logs. |
| **Digital passes** | Signed QR passes, browser viewing, printable layouts, PDF downloads, and transactional email delivery. |
| **Android GatePass** | Station unlock, online pass checks, a cached registry for offline admission, and reconnection synchronization. |
| **Sales summary portal** | Confirmed sales, paid and complimentary tickets, channel/category breakdowns, staff activity and remaining inventory. |
| **Attendance portal** | Gate-scoped admission activity, supervisor views across gates, search, pagination and periodic refresh. |
| **Observability service** | Sanitized error reporting, job health, infrastructure metrics, and email-delivery telemetry. |

## Capabilities

### Customer experience

- Category-based ticket selection with quantity controls and availability feedback.
- Clerk sign-in and sign-up, with recovery UI for authentication asset failures.
- A fifteen-minute checkout countdown and state recovery across refreshes.
- Receipt preparation, image compression, upload, and replacement flows.
- Recovery after uncertain upload responses without creating a second order.
- Student-pass identification collected as order information.
- Account ticket history, individual passes, printing, and PDF access.
- A venue-layout image and configurable WhatsApp support links.

### Staff operations

- Separate cockpit and POS authorization boundaries.
- Receipt-review locks and explicit order-state transitions.
- Gemini-assisted extraction with a manual-review fallback.
- Approval, rejection, grace-period handling, expiry, and revocation support.
- Category-and-count POS issuance with staff and payment records.
- Telegram alerts for pending review and subsequent decision updates.
- Sales reconciliation using approved orders, issued tickets, and category quantities.

### Delivery and reliability

- D1-backed task intent committed with business changes.
- Queue processing with leases, bounded retries, and per-action completion receipts.
- State checks that prevent stale receipt or rejection jobs from acting on newer decisions.
- Confirmation emails generated from committed issued-ticket records.
- Signed Google Sheets recovery synchronization and synchronization receipts.
- Inventory coordination and recovery checks across reservation and revocation paths.

### Telegram notification service

The Telegram bot connects the receipt workflow to the staff verification group. New receipts create review alerts; replacement receipts update the existing alert where possible; approval updates communicate the issued passes and verifier decision. Stored message identifiers keep these updates tied to the same order.

Notifications use the D1 outbox and Ops queue with bounded requests, retries and checks against the latest order state. A Telegram timeout does not fail checkout or undo a saved approval. Transient edit failures remain retryable instead of immediately creating duplicate alerts, and exhausted delivery attempts are reported to Honeybadger. See the [Telegram integration guide](docs/integrations/telegram.md) for configuration, recovery and verification.

### Gate admission

- Station-scoped operating credentials and a locally cached ticket registry.
- Online verification and duplicate-admission feedback.
- Offline admission records queued for synchronization on reconnection.
- Category-aware pass presentation and gate attendance reporting.
- Staged bulk registry downloads with snapshot, page-integrity, freshness and duplicate-record checks before activating the local cache. Failed downloads retain the previous registry.

Independent offline stations require registry refresh and reconciliation; they cannot instantly observe another disconnected station or a newly revoked pass.

### Sales and attendance reporting

The [sales summary portal](ticket-summary/README.md) counts revenue once per approved order, separates paid and complimentary tickets, and excludes revoked, rejected, expired and unfinished orders. Period filters, channel trends, category breakdowns and staff views support reconciliation. Remaining inventory includes active checkout holds; historical dates group currently valid sales by approval date rather than reconstructing an earlier database state.

The [attendance portal](apps/viramayak-attendance/README.md) reports admissions against individual issued tickets. Gate operators see their own gate; supervisors can inspect all gates, one gate or older unassigned scans. Search and pagination support the activity view. Visible sessions refresh every ten seconds with one request in flight, and failed refreshes retain the previous results. Offline admissions appear after the scanning device synchronizes. The portal does not return ticket tokens, signatures, contact details or receipt evidence.

### Observability and email-delivery telemetry

Honeybadger captures sanitized browser and Worker errors and monitors background-job check-ins. The dedicated [observability Worker](services/viramayak-observability/README.md) exports Cloudflare runtime, D1, Queue and R2 metrics to Datadog, including latency, runtime outcomes, backlog and collector health.

The same service verifies signed Resend lifecycle webhooks and forwards normalized delivery telemetry while discarding customer details and message bodies. Delivery-event counters describe received events, not unique-email totals, because webhook retries can repeat events. See the [observability integration guide](docs/integrations/observability.md) for the feed and verification boundaries.

### Google Sheets recovery mirror

Google Apps Script and Google Sheets provide a [signed secondary transaction record](docs/integrations/disaster-recovery.md) of order transitions, issued passes and staff decisions. The `SYNC_DR` outbox action records synchronization outcomes in D1, while request timestamps and nonces support validation at the Apps Script receiver. Category quantities can synchronize without depending on legacy seat metadata.

The mirror complements separate D1 exports, R2 object backups and inventory recovery tooling. It is an operational recovery record, not a complete backup of every application store.

## Order-to-admission workflow

| Stage | Application behavior |
| --- | --- |
| **1. Discover** | Visitors explore the event website and public event material. |
| **2. Book** | An authenticated customer selects categories and quantities; the backend validates prices and availability. |
| **3. Submit evidence** | A receipt is stored in R2, with background work recorded for receipt assistance and staff notification. |
| **4. Review** | Authorized staff inspect the evidence and approve, reject, or request a replacement within the supported workflow. |
| **5. Issue and deliver** | Approval creates issued-ticket records. The delivery pipeline generates passes and sends the confirmation email and PDF. |
| **6. Admit** | GatePass checks the pass online or uses its cached registry when offline. Pending admissions synchronize after reconnection. |
| **7. Reconcile** | Sales and attendance views support review of issued passes, payment channels, categories, staff activity, and admission state. |

The implemented customer payment flow uses **bank-transfer evidence and staff verification**. Automated receipt reading assists that decision; it does not establish bank settlement.

## Architecture

```mermaid
flowchart TB
    Customers[Customers] --> Web[Astro website and storefront]
    Web --> Auth[Clerk and Turnstile]
    Web --> API[Backbone Worker]
    Staff[Authorized staff] --> Ops[Ops Worker: cockpit and POS]
    Gate[Android GatePass] --> API
    API --> Inventory[Inventory Durable Object]
    API --> DB[(D1 ledger and outbox)]
    API --> R2[(R2 receipt storage)]
    Ops --> Inventory
    Ops --> DB
    DB --> Jobs[Outbox replay and Queues]
    Jobs --> Ops
    Ops --> Delivery[Resend · Gemini · Telegram · Sheets]
    API -.-> Monitoring[Error reporting and telemetry]
    Ops -.-> Monitoring
```

The public API, staff workflows, and background delivery have separate deployment boundaries. D1 stores order and task state; the inventory Durable Object coordinates availability; R2 stores uploaded evidence; Queues transport asynchronous work.

The outbox retains unfinished work when immediate delivery fails. External providers remain separate systems, so delivery uses retries, idempotency controls, and current-state checks rather than assuming a single transaction spans every service.

Read the [architecture guide](docs/architecture/README.md), [application boundaries](MONOREPO.md), and [API reference](API_CONTRACT.md) for the detailed implementation.

## Technology and integrations

| Area | Technology | Responsibility |
| --- | --- | --- |
| Web interfaces | Astro, TypeScript, Tailwind CSS | Public pages, checkout, and staff interface generation. |
| Edge execution | Cloudflare Pages and Workers | Static delivery, public APIs, staff routes, and scheduled work. |
| Persistence | D1, R2, Durable Objects | Business records, receipt objects, and inventory coordination. |
| Asynchronous work | Cloudflare Queues and transactional outbox | Deferred delivery, retries, and retained task state. |
| Customer identity | Clerk | Customer sessions and verified ownership of protected resources. |
| Staff access | Cloudflare Access and signed sessions | Staff identity, station access, and scoped operations. |
| Bot checks | Cloudflare Turnstile | Server-verified booking action and hostname checks. |
| Receipt assistance | Google Gemini | Structured receipt extraction and manual-review fallback. |
| Email | Resend | Transactional messages, attachments, and delivery events. |
| Pass rendering | pdf-lib and uqr | PDF tickets, QR rendering, and printable passes. |
| Staff notifications | Telegram Bot API | Review alerts and order-decision updates. |
| Recovery mirror | Google Apps Script and Sheets | Signed secondary transaction logging. |
| Error monitoring | Honeybadger | Browser and Worker errors, sanitized context, and job check-ins. |
| Telemetry | Datadog and Cloudflare analytics | Runtime metrics and normalized delivery telemetry. |
| Admission app | Kotlin, Jetpack Compose, Room, Retrofit | Android UI, local registry, and backend synchronization. |
| Search discovery | Sitemap, metadata, IndexNow | Crawl discovery, social previews, and explicit URL submission. |

Each provider has its own setup, failure behavior, and verification boundary. The [integration catalogue](docs/integrations/README.md) links the source and configuration guides for every integration above.

## Repository structure

```text
viramayak.live/
├── src/                         Astro storefront and browser logic
├── public/                      Assets, crawler files, headers and redirects
├── functions/                   Cloudflare Pages Functions
├── apps/
│   ├── viramayak-website/        Event homepage and souvenir presentation
│   └── viramayak-attendance/     Gate attendance portal
├── backend/
│   ├── viramayak-backbone/       Ticketing API, inventory and gate endpoints
│   └── viramayak-ops/            Cockpit, POS, reporting and background jobs
├── services/
│   └── viramayak-observability/  Metrics and delivery-event exporter
├── mobile/
│   └── viramayak-gatepass/       Android admission app
├── ticket-summary/              Sales portal and shared collector
├── migrations/                  Earlier storefront schema migrations
├── scripts/                     Maintenance, synchronization and review tools
├── tests/                       Root regression tests
├── docs/                        Architecture, integration and operations guides
└── legacy/                      Earlier implementations and media paths
```

Components retain their own package manifests and build boundaries. Generated UI bundles and shared reporting mirrors must be synchronized with their authored source when changed. Historical migrations remain with the component that owns them.

## Getting started

### Prerequisites

- **Node.js 26.13 or compatible 26.x**, following [`.node-version`](.node-version) and the root package's engine requirement.
- **npm 12.2.1** for the root project. Nested components declare their own package managers and lockfiles.
- **PowerShell 7** for PowerShell maintenance and deployment scripts.
- For Android: **JDK 17**, Android Studio or the required Android SDK, and the checked-in Gradle wrapper.
- For complete ticket workflows: isolated backend resources and the relevant provider configuration.

### Storefront development

```sh
git clone https://github.com/pamidu1540/viramayak.live.git
cd viramayak.live
npm ci
npm run dev
```

The source repository is public under MPL-2.0. Configure visitor-visible inputs from [`.env.example`](.env.example) through your local environment. Authentication and checkout require a matching Clerk instance, backend, Turnstile settings, and storage bindings.

The example configuration intentionally contains placeholders. A production build checks authentication configuration and can reject an unconfigured checkout.

### Event homepage development

The separate event homepage has its own development entry point:

```sh
cd apps/viramayak-website
npm ci
npm run dev
```

Follow that application's manifest for its package-manager version. The demonstration media keeps the presentation inspectable without distributing private event artwork.

### Backend and Android development

Use the component guides for dependency installation, configuration, bindings, and checks:

- [Backbone API](backend/viramayak-backbone/README.md)
- [Staff operations](backend/viramayak-ops/README.md)
- [Sales portal](ticket-summary/README.md)
- [Attendance portal](apps/viramayak-attendance/README.md)
- [GatePass Android](mobile/viramayak-gatepass/README.md)
- [Observability exporter](services/viramayak-observability/README.md)

Root dependency installation does not install every nested component. Use synthetic records and isolated resources for development.

## Configuration

| Configuration group | Examples and guidance |
| --- | --- |
| Storefront display and browser identifiers | [Root environment example](.env.example) |
| Ticketing API, signing and booking verification | [Backbone example](backend/viramayak-backbone/.dev.vars.example) |
| Staff access, delivery and reporting | [Ops example](backend/viramayak-ops/.dev.vars.example) |
| Metrics and signed delivery events | [Observability example](services/viramayak-observability/.dev.vars.example) |
| Sales portal sessions | [Summary example](ticket-summary/.dev.vars.example) |
| Attendance station sessions | [Attendance example](apps/viramayak-attendance/.dev.vars.example) |
| Android API and release signing | [GatePass setup](mobile/viramayak-gatepass/README.md) |

Resource bindings, routes, and schedules are declared in each component's Wrangler configuration. Provider credentials, ticket-signing secrets, station PINs, and release-signing material belong in a private credential store and the intended runtime environment.

`PUBLIC_` variables are visible to visitors and may be embedded in a web build. Use them only for publishable identifiers and intentionally public display information. See [configuration ownership](docs/integrations/configuration.md) for the complete map.

## Verification

From the root project:

```sh
npm run check
npm run check:licenses
npm run lint
npm test
npm run test:maintenance
npm run review:public
```

| Check | Coverage |
| --- | --- |
| Type checking | Astro diagnostics and TypeScript compilation checks. |
| Root regression suite | Authentication, checkout recovery, receipt races, timers, cart reset, deployment tooling, and publication preparation. |
| Sales summary suite | Approved/revoked accounting, sessions, PIN controls, and source parity. |
| Maintenance checks | HTTP status, headers, route boundaries, staff write blocking, and restoration behavior. |
| Public-source review | Configured credential signatures and private artifacts, with redacted findings. |
| Component suites | Inventory recovery, revocation, OCR, notifications, tasks, and staff boundaries in their owning packages. |

The clean source was verified on **14 December 2026** with **55 root tests**, the sales summary suite, maintenance checks, and type checking. Existing unused-variable hints and lint warnings are recorded separately from test failures. The publication audit also inspected committed blobs and decoded generated source bundles.

Live provider delivery, physical-device scanning, and deployment health require their own checks. [Contributing](CONTRIBUTING.md) describes the change workflow and verification scope.

## Operations and recovery

The deployment entry point selects a component explicitly:

```pwsh
pwsh -File scripts/deploy-stack.ps1 -Target homepage -Action status
pwsh -File scripts/deploy-stack.ps1 -Target backbone -Action status
pwsh -File scripts/deploy-stack.ps1 -Target ops -Action status
```

The script also supports `build` and `deploy` actions once the target environment is configured. Consult the [deployment guide](docs/LOCAL_DEPLOYMENT.md) before executing them.

| Operation | Implementation boundary |
| --- | --- |
| Deployment | Targets are independent; deploying one component does not deploy all services or apply every migration. |
| Build receipts | Ignored receipts record source/artifact fingerprints and deployment identifiers. |
| Failed delivery | Retained tasks, action receipts, retries, and queue replay support recovery. |
| Reservation expiry | Scheduled processing reconciles expired orders and inventory state. |
| Revocation | Order validity, issued tickets, released capacity, and audit bookkeeping must agree. |
| Disaster recovery | D1, R2, inventory state, and the signed Sheets mirror have distinct recovery roles. |
| Search submission | IndexNow compares live verification and sitemap configuration before submitting URLs. |

GitHub Actions are disabled, repository webhooks are absent, and Cloudflare Pages Git integration is disconnected. **Pushing source does not deploy this system.**

## Security and privacy

- Customer tokens are verified server-side before protected data is returned.
- Receipt access requires owner authorization or the appropriate upload capability.
- Staff and gate operations use separate authorization boundaries.
- Ticket signing and approval decisions remain on the backend.
- Booking creation checks Turnstile action and hostname on the server.
- Upload, request, and external-response limits bound processing.
- Monitoring adapters redact sensitive fields and strip credential-bearing URL parameters.
- Recovery exports, private configuration, credentials, signing keys, and customer evidence remain outside source control.

Original event media and encoded artwork were replaced with generated neutral examples. Licensed fonts and build tooling retain their notices. These substitutions preserve application features while excluding private original documents and artwork.

For a suspected vulnerability, use a private maintainer contact channel. Avoid posting real receipts, tokens, customer records, or exploitable details in a public issue. See the [release review](docs/PUBLIC_RELEASE.md), [publication record](docs/PUBLICATION_STATUS.md), and [third-party notices](THIRD_PARTY_NOTICES.md) for the audit scope and retained-material policy.

## Project scope

| Area | State |
| --- | --- |
| Bank-transfer receipt workflow | Implemented, with staff verification and digital pass delivery. |
| Category admission | Implemented; historical seat structures remain for migrations and old-record compatibility. |
| Offline admission | Implemented with cached registry and reconnection reconciliation. |
| Payment gateway overlay | OnePay was investigated; a completed gateway integration is not included. |
| Production services | Operational retirement is recorded; reactivation requires deliberate configuration and verification. |
| Original event media | Preserved privately; this repository includes demonstration replacements. |

Use the [retirement record](docs/SERVICE_RETIREMENT.md) and [repository status](docs/REPOSITORY_STATUS.md) when reviewing the current operational state.

## Documentation

| Guide | Contents |
| --- | --- |
| [Documentation index](docs/README.md) | Entry point for application and operational guides. |
| [System overview](docs/PROJECT_OVERVIEW.md) | Features, workflows, and implementation references. |
| [Architecture](docs/architecture/README.md) | Service, storage, trust, and delivery boundaries. |
| [Integration catalogue](docs/integrations/README.md) | Provider setup, configuration, behavior, and verification. |
| [API reference](API_CONTRACT.md) | Routes, authentication, and request responsibilities. |
| [Source ownership](MONOREPO.md) | Authored source, generated mirrors, and build boundaries. |
| [Deployment tooling](docs/LOCAL_DEPLOYMENT.md) | Targets, fingerprints, receipts, and verification. |
| [Asset management](docs/ASSET_MANAGEMENT.md) | Source assets, generated variants, and compatibility paths. |
| [Search indexing](docs/SEO.md) | Metadata, crawl discovery, and IndexNow. |
| [Disaster recovery](DR_SCRIPT_EVALUATION.md) | Secondary transaction logging and recovery boundaries. |
| [Publication preparation](docs/PUBLICATION.md) | The private authoring archive's clean-source preparation process. |

## Contributing and project members

Read [CONTRIBUTING.md](CONTRIBUTING.md) before changing an application boundary, order status, schema, or generated mirror. Keep changes focused, document resulting behavior, use synthetic fixtures, and run the checks relevant to the affected component.

VIRAMAYAK was built through the shared work of the project team:

| Project member | GitHub |
| --- | --- |
| pamidu1540 | [@pamidu1540](https://github.com/pamidu1540) |
| DILSHANKT2004 | [@DILSHANKT2004](https://github.com/DILSHANKT2004) |
| Prabhash174 | [@Prabhash174](https://github.com/Prabhash174) |
| Thisun07 | [@Thisun07](https://github.com/Thisun07) |
| Chamidu052 | [@Chamidu052](https://github.com/Chamidu052) |

Thank you to the event organizers and volunteers who supported the project, and to Anuhas, Marketing Head, for the support throughout its delivery.

## License and third-party materials

The project's original source is licensed under the **[Mozilla Public License 2.0](LICENSE)**. Distributed changes to covered source files remain under MPL-2.0; separately licensed components retain their own terms.

See [LICENSING.md](LICENSING.md) for coverage and distribution responsibilities, [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for upstream attribution, the [dependency inventory](docs/THIRD_PARTY_DEPENDENCIES.md) for package terms, and the [compatibility review](docs/LICENSE_REVIEW.md) for MPL integration details. Fonts, the Gradle Wrapper, SDKs and native libraries are not relicensed by this project license.

---

[Back to contents](#contents) · [Event website](https://viramayak.live) · [Documentation](docs/README.md)
