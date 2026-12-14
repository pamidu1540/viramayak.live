# Canonical hostname redirects

Independent production Worker for `www`, `m`, and `tickets` aliases. It responds at the edge without contacting the legacy origin, avoiding its HTTP 525 errors. Existing proxied DNS records are required for Worker routes. No database, secret or application binding is needed.

`www` and `m` preserve paths and query strings on the HTTPS apex. The `tickets` root opens `/tickets/`; other paths are preserved. GET and HEAD use 301; other methods use 308 to preserve the method and body. Redirects are cached for five minutes.

From the Backbone repository:

```sh
node node_modules/wrangler/bin/wrangler.js deploy --config redirects/wrangler.jsonc --dry-run
node node_modules/wrangler/bin/wrangler.js deploy --config redirects/wrangler.jsonc
```

This configuration deploys only the redirect Worker, independently of pending Backbone changes. Do not replace these exact routes with a wildcard: operational hosts depend on their existing routes. Do not delete the wildcard DNS record without first adding explicit DNS for the operational hosts.

To roll back, remove only the three routes assigned to `viramayak-canonical-redirects`, then delete that Worker. This restores the old routing, including its broken legacy origin. A future replacement should instead use Cloudflare Redirect Rules or register the aliases with Pages and correct their DNS before retiring the Worker.
