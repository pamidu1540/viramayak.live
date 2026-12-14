# Telemetry deployment checklist

1. Configure your own account, database, queue and bucket identifiers in the Worker configuration.
2. Supply DATADOG_API_KEY, CLOUDFLARE_ANALYTICS_TOKEN and RESEND_WEBHOOK_SECRET through the deployment secret store.
3. Run the normalization tests and a Wrangler dry run before deployment.
4. Verify signed webhook handling and metrics intake in a disposable environment.
5. Attach Tail consumers only on a supported Workers plan.
6. Record deployment receipts and upstream webhook identifiers outside the public repository.

Rotate any credentials previously included in webhook URLs, diagnostics or repository history before publication. Removing a URL from the current files does not revoke its credential.
