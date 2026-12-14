# Facebook browser syntax-error investigation

## Report

Honeybadger recorded five `SyntaxError: Unexpected end of input` notices on
`/tickets/` on 18 October 2026, 00:29–00:31 Asia/Colombo. The reported client was
Facebook Android 582.0.0.50.54. The supplied notice has no script filename, line,
column, or stack trace. Its last request breadcrumb is `/api/tickets/categories`.

## Findings

- Read-only HTTP inspection returned the same ticket HTML for standard and
  reported Facebook user-agent headers.
- The served first-party JavaScript, static imports, inline executable scripts,
  and Honeybadger library parsed successfully with Acorn. This is syntax
  inspection, not reproduction in the Facebook app. The Cloudflare Insights
  beacon could not be fetched because its hostname did not resolve in the local
  environment; it was not inspected.
- The category refresh catches response JSON parsing failures. The category
  request starts inside the ticket module, so its presence indicates that the
  module already parsed and began execution. It does not identify which script
  subsequently failed.
- `Layout.astro` supplied `beforeNotify` as a `configure()` property. Inspection
  of the served Honeybadger 6.16 client and its documented API shows hooks must
  be registered with `Honeybadger.beforeNotify(handler)`. The old placement did
  not register the existing filtering and URL sanitization hook.
- The revision was hardcoded to `2026.1.0`, preventing release identification.

## Changes

- Register the existing hook through `Honeybadger.beforeNotify()`.
- Identify the release through `PUBLIC_APP_REVISION`, then
  `CF_PAGES_COMMIT_SHA`, with a build-time timestamp fallback.
- Add browser execution context and capture matching runtime errors' source URL
  (without query or fragment), line, column, and whether a stack was supplied.
  Match by message and a short time window to avoid associating unrelated
  reports. No form contents or storage values are collected by this addition.
- Keep syntax errors reportable, including errors in Facebook's browser.

## Remaining diagnosis

The original syntax error's cause is **unconfirmed**. A truncated script,
dynamically evaluated code, or injected browser script remain possibilities.
User-agent HTTP requests do not reproduce Facebook's JavaScript injection or
WebView execution. Obtain the original backtrace, or inspect a fresh occurrence
after deploying these diagnostics, before attributing it to application or
third-party code. The diagnostic patch was subsequently deployed with the
branding release below; the original Facebook error remains unconfirmed.

## Follow-up: cache hypothesis

Read-only production inspection on 18 October found:

- `/tickets/` returns `Cache-Control: public, max-age=0, must-revalidate`
  and `CF-Cache-Status: DYNAMIC`.
- All seven first-party script modules referenced by the ticket page and their
  static imports had identical SHA-256 hashes when comparing ordinary requests
  against unique query-string cache keys. Fresh keys returned cache misses.
  Every inspected module parsed successfully.
- Custom-domain and Pages-origin HTML referenced the same script URLs. The
  ticket module's decompressed bytes also matched between those hosts and
  between Brotli and identity responses.
- An ETag conditional request returned `304` with no body, as expected. A
  nonexistent `/_astro/` script returned `404`, HTML content type, and `no-store`.
- The zone has no cache-phase entrypoint ruleset or Page Rules; Rocket Loader
  and automatic JS minification are off. Zone browser cache TTL is 14,400
  seconds, while the inspected HTML and hashed assets expose the policies above.
- No project service worker or browser Cache API implementation was found in
  the storefront source. The Worker public-data cache covers API display data,
  not JavaScript assets.

These observations do not reproduce a stale or truncated edge-cache response.
They cannot inspect the affected device's historical Facebook WebView cache,
or exclude a transient problem at the original occurrence time. No cache rules,
TTLs, production data, or cache contents were changed or purged.

Reference: [Honeybadger beforeNotify hooks](https://docs.honeybadger.io/lib/javascript/reference/configuration/#beforenotify-handlers).
