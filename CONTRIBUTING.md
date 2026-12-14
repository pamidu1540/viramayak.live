# Contributing

Use the [documentation index](docs/README.md) and [application boundaries](MONOREPO.md) to find the component that owns a change.

## Before changing code

1. Read the component README, package manifest and relevant handler or page.
2. Check every caller, migration and background task when changing schemas, status values or API payloads.
3. Keep generated UI bundles synchronized with their authored source using the owning component's script.
4. Use synthetic customer data. Obtain credentials from an external secret store and supply them through environment bindings; never add them to source, examples, logs or generated artifacts.

## Local development

Use the Node version in .node-version and the package-manager version in each package.json. Run commands from the component directory. For the root storefront:

```pwsh
npm ci
npm run dev
npm run check
npm run check:licenses
npm run lint
npm test
npm run review:public
```

Use npm run test:maintenance for the local HTTP maintenance boundary check. npm run review:public inspects tracked and nonignored files for configured credential and artifact patterns; it does not inspect historical objects or binary contents.

The root build performs configuration checks before generating output and needs valid build-time authentication configuration. A public-source checkout with placeholders may intentionally fail that guard. Read [deployment tooling](docs/LOCAL_DEPLOYMENT.md) before building a deployment target; the root deploy script targets the separate event homepage.

## Review

Contributions to the project's original source follow MPL-2.0. Preserve upstream copyright and license notices, add the appropriate SPDX comment to new first-party source, and update the [dependency inventory](docs/THIRD_PARTY_DEPENDENCIES.md) when dependencies change. Include only contributions you have the right to license. See [LICENSING.md](LICENSING.md) for coverage and release obligations.

Use a focused branch and describe the resulting behavior, relevant checks and unresolved limits. For API changes, update [API_CONTRACT.md](API_CONTRACT.md), the owning route and every client. Keep authorization and ticket signing decisions on the server.

GitHub validation is manual and the existing remote workflow is disabled. Cloudflare Pages is disconnected from Git. A commit or push does not deploy the website. Deployment, remote history replacement and repository visibility changes require their own review. See the [public release review](docs/PUBLIC_RELEASE.md) before publishing.
