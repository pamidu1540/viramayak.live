# Telegram verifier notifications

Telegram alerts help staff discover receipts awaiting review and see subsequent decisions. Order state remains authoritative in D1 and the cockpit; receiving a chat message is not an approval transaction.

## Implemented paths

The durable pending-order path uses the `SEND_TELEGRAM_PENDING` action in the [Ops consumer](../../backend/viramayak-ops/src/queue/consumer.ts). [Telegram notifications](../../backend/viramayak-ops/src/lib/telegram-notifications.ts) reread the order and receipt key before delivery. An old job cannot notify staff for a replaced receipt or an already-reviewed order. Message identifiers are stored so receipt replacements can edit the existing alert when possible.

The source also retains a [Backbone direct notification helper](../../backend/viramayak-backbone/src/lib/telegram.ts). Its result distinguishes disabled, sent and failed delivery, including timeout and configuration reasons. Review callers when changing notification behavior; the presence of a direct helper does not remove the queued delivery path.

Transient edit failures are retried as edits instead of immediately creating duplicate messages. External requests are bounded, and terminal failures are reported to Honeybadger. Per-action outbox receipts prevent a successful OCR action from making a failed notification disappear as a completed bundled task.

## Configuration

Supply `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` and `TELEGRAM_NOTIFICATIONS_ENABLED` to the owning Worker. Use a private staff group and grant the bot only the access required for alerts. These variables belong in deployment configuration; do not include the operational group identifier or token in examples, logs or screenshots.

## Verification and recovery

The backend Telegram tests exercise timeout, API rejection, response bounds and runtime wiring. Ops tests cover pending alerts and decision handling. Use a separate test bot/group for a live acceptance test and obtain authorization before sending.

When a delivery fails, verify that the outbox action remains retryable and that the source order still qualifies. Replay the retained task rather than inventing a second order or bypassing current-state checks. An operator-triggered retry may still encounter provider failure; report its result separately from the saved business transaction.
