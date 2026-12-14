# Gemini receipt assistance

Gemini extracts payment evidence for staff review. It does not establish that money settled in the bank account and does not replace a verifier's approval decision.

The [receipt upload route](../../backend/viramayak-backbone/src/routes/storefront.ts) validates and stores an image in R2. The `RUN_SLIP_OCR` action reads the retained image and invokes the [OCR adapter](../../backend/viramayak-ops/src/lib/ocr.ts). The result includes receipt classification, amount, reference, bank, transaction date, confidence and a plain-language warning where available.

## Processing bounds

The adapter permits JPEG, PNG and WebP, rejects empty or oversized images, bounds extracted strings, asks for structured JSON, and uses a configured sequence of model names with bounded attempts and request timeouts. The model list is source configuration and must be checked for availability when reactivating the service; its presence does not prove current account access.

Missing credentials or exhausted automatic processing leaves a manual-review fallback. Retryable provider failures can be retried by the durable outbox. Receipt replacement and order-state checks prevent old jobs from overriding newer evidence. See [consumer](../../backend/viramayak-ops/src/queue/consumer.ts) and [Backbone OCR implementation](../../backend/viramayak-backbone/src/lib/ocr.ts).

## Setup and verification

Supply `GEMINI_API_KEY` to the Worker that processes OCR. Restrict the provider credential and use the appropriate account/project for the deployment. Receipt images leave the application boundary for processing, so test with synthetic receipts and account for this data flow in the privacy policy.

Run the OCR engine and background-task regression tests. Check missing credentials, unsupported media, corrupt output, timeout, rate limits, model fallback and receipt replacement. A successful unit test does not establish model availability or bank settlement. Do not include real receipts or extracted customer banking details in published fixtures or monitoring context.
