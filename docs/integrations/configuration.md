# Configuration ownership

Example files list configuration names without operational credentials. Empty required values deliberately prevent an operational service from authenticating or contacting its providers. Supply private values through the deployment secret store or process environment; do not replace the examples with live values in Git.

| Component | Example | Resource bindings |
| --- | --- | --- |
| Storefront | [root browser configuration](../../.env.example) | Pages Functions receive their own runtime bindings |
| Ticketing API | [Backbone](../../backend/viramayak-backbone/.dev.vars.example) | D1, R2, inventory Durable Object, task queue |
| Staff operations | [Ops](../../backend/viramayak-ops/.dev.vars.example) | D1, R2, inventory/service bindings, task queue |
| Telemetry exporter | [observability](../../services/viramayak-observability/.dev.vars.example) | Provider/resource identifiers; no business D1 binding |
| Sales portal | [summary](../../ticket-summary/.dev.vars.example) | D1, inventory service and static assets |
| Attendance portal | [attendance](../../apps/viramayak-attendance/.dev.vars.example) | D1 and static assets |
| Android | [GatePass](../../mobile/viramayak-gatepass/README.md) | Backend endpoint, station credentials, local registry and private release signing |

Wrangler configuration files declare resource bindings, routes, schedules and compatibility settings. A secret variable cannot substitute for a missing D1 or R2 binding. Likewise, copying a database identifier into an example does not provision a database or authorize access to it.

The storefront's `PUBLIC_` configuration becomes visible to visitors and may be embedded at build time. Use it only for publishable provider identifiers, public display details and revision metadata. Backend signing secrets, provider API credentials, station PINs and Access policies have separate ownership and must remain private.

The shared ticket signing configuration and inventory authentication must agree between cooperating services. Email, OCR and recovery credentials are needed by the service that performs those actions. An observability ingestion key does not grant provider administration access. Review each service's environment interface and integration guide when activating only a subset of the system.

The root environment example is a variable catalogue, not a request to store secrets in a file. For local Workers, inject the values through your approved workflow; if an ignored `.dev.vars` is used locally, protect it and never publish it. Database tests should use synthetic records and isolated bindings.
