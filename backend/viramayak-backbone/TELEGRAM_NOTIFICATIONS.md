# Direct verifier group notifications

Backbone owns this integration. Implementation: `src/lib/telegram.ts`; trigger: `src/routes/storefront.ts`; regression checks: `scripts/test-telegram-notifications.cjs`.

## Trigger and message

After R2 stores a receipt and the atomic D1 receipt/outbox transaction confirms the transition to `UNDER_REVIEW`, Backbone schedules one plain-text Telegram group message with `ctx.waitUntil()`. The message includes attendee name, reference, total ticket count, per-category counts, amount, and submission time formatted in `Asia/Colombo` without a timezone label. A successfully replaced receipt edits the existing alert when its Telegram message ID is available.

The message contains no customer contact details, images, QR codes, buttons or links. After Cockpit approval commits, Ops edits the pending message to show the issued tickets, verifier name and approval time. If its message ID is missing or Telegram cannot edit the earlier message, Ops sends a new approval confirmation and stores its ID. The order message and chat IDs are stored on the shared D1 `orders` row; older orders with null IDs remain supported.

## Configuration and credentials

- `TELEGRAM_BOT_TOKEN`: Worker secret from BotFather.
- `TELEGRAM_CHAT_ID`: Worker secret containing the negative numeric verifier group ID.
- `TELEGRAM_NOTIFICATIONS_ENABLED`: exact string `true` to enable. Production config enables it.

Both Backbone and Ops need these same Telegram settings. Configure Ops secrets separately; binding credentials to Backbone does not make them available in Ops. These local source changes do not deploy either Worker.

The bot must belong to the configured group and have permission to send messages. To update credentials in the encrypted workspace vault, run:

```pwsh
pwsh -File backend/viramayak-backbone/scripts/set-telegram-vault.ps1
```

Set `VIRAMAYAK_VAULT_SCRIPT` to your external encrypted-vault helper before running the command. The helper prompts for the token with hidden input, stores both values in the vault, and does not contact Cloudflare or send a message. Vault updates do not automatically rotate deployed Worker secrets.

Never export credentials into project files, command arguments, logs or chat. Telegram embeds the bot token in the outbound API URL; logging raw fetch errors or request URLs would expose it. The notifier logs only safe outcome fields.

## Delivery limits

Checkout does not await Telegram. It commits the pending alert to the D1 outbox with the receipt transition, then Ops delivers it asynchronously. Each Telegram API call has an 8-second timeout, a 32 KiB response bound and redirect rejection. Configuration errors, HTTP rejection, malformed responses and network failures do not fail checkout; transient delivery errors leave the task open for retry. Exhaustion is reported to Honeybadger.

Pending receipt alerts are dispatched through the durable D1 outbox and Ops queue. Transient Telegram failures retry with the existing bounded background-task policy (up to eight attempts); exhausted tasks are reported through the queue's Honeybadger failure path. A timeout can happen after Telegram accepts a message but before its ID is saved, so a later retry may create a duplicate alert. Reuploads edit the saved pending message when possible and do not fall back to a new message on transient edit failures. Telegram's group limit is 20 messages per minute; large bursts may still need rate-aware scheduling.

See [Telegram sendMessage](https://core.telegram.org/bots/api#sendmessage), [Telegram rate limits](https://core.telegram.org/bots/faq#my-bot-is-hitting-limits-how-do-i-avoid-this) and [Workers waitUntil lifetime](https://developers.cloudflare.com/workers/runtime-apis/context/#waituntil).

## Deployment sequence

Apply `migrations/0022_telegram_order_message_tracking.sql` to the shared D1 database, and bind the same Telegram settings to both Workers before deploying Backbone and Ops. Both Worker versions and the schema are needed for the message to transition from pending to approved.

1. Verify bot identity, group membership and send permission using read-only Bot API methods; do not log raw API errors.
2. Check backend tests, TypeScript, lint and Wrangler dry-run.
3. Stage code with `wrangler versions upload --keep-vars --strict`. This preserves dashboard variables and leaves production traffic unchanged.
4. Read the two credentials from the vault into memory and pipe a JSON object to `wrangler versions secret bulk`. Never save this object to a file. This creates a new version from the latest uploaded version without activating it. Confirm that no concurrent upload changed that latest version first.
5. Inspect the ready version: uploaded code hash, existing secrets, Telegram secrets and flag, D1/R2/queue bindings, Durable Object namespace and compatibility settings. Check that the live deployment has not changed during staging.
6. Activate the verified version at 100% with `wrangler versions deploy <version-id>@100 --yes`. Leave routes, cron schedules, Ops and queue consumers unchanged.
7. Recheck production health, categories and deployed bindings. A real notification requires a successful customer receipt submission; local mocked delivery and permission checks do not prove live delivery.

The versions workflow follows [Cloudflare secret staging](https://developers.cloudflare.com/workers/configuration/secrets/). Ordinary `wrangler secret put` or `secret bulk` activates a version immediately and should not be used during this staged rollout.


## Runtime compatibility

The notifier uses redirect: manual and rejects non-success HTTP statuses without following redirects. This avoids the unsupported redirect: error behavior in the Workers runtime while keeping bot credentials out of redirected requests. Runtime regression checks mock the outbound service; they do not send group messages.

Keep bot credentials, group identifiers, order references, message IDs and deployment receipts in private operational records. A successful mock test does not establish live delivery.
