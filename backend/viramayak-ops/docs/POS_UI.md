# POS presentation

The POS page is authored in `src/pages/index.astro`, styled through `src/pos-tailwind.css` and `src/pos-polish.css`, and connected to the existing staff API by `src/pos-client.js`.

Categories appear in ascending price order: STUDENT PASS 200, Main Floor, Comfort Zone, Premium Circle and VIP Lounge. Checkout groups the four customer fields and payment method on the left, with the order summary and issue button together on the right. Narrow screens stack these groups in that same input-to-review order.

`scripts/build-ui.cjs` builds the Astro page, compiles styles and refreshes the versioned Worker bundles. Edit source files, not generated `pos.html` or `pos-html.ts`.

## Activity controls

Ticket selection and customer/payment occupy consecutive full-width rows to avoid empty space beside checkout. Recent activity appears below them. The table has a scrolling body and sticky column headers. Search, sorting and page size operate on loaded entries. The default `/api/pos/activity` feed returns the latest 25 activity entries. Selecting Revoked calls the same authorized endpoint with `view=revoked`, filtering before its limit so historical revocations remain discoverable. The result label says “loaded entries” because each feed remains bounded to 25 entries.

Changing search, event filter, sort or page size returns to page one. Automatic refresh keeps the current page where possible and clamps it if the feed becomes shorter. A failed refresh retains the previous entries and offers retry. Manual refresh shares the existing overlap guard. Existing polling frequency is unchanged.

The Revoked filter includes both explicit revocation events and historical sales whose current status is REVOKED. Sale events that were later revoked remain labelled separately from actual revocation events. Historical amounts are struck through for revoked sales; these rows are activity records, not a replacement for summary accounting.

## Operational boundaries

The UI retains the existing station PIN/session flow, optional customer fields, signed inventory coordination, category/quantity limits, confirmation before issuance and PDF printing. The only backend addition is the bounded read filter on the activity endpoint. No database schema, queue, cron, authorization, stock or issuance change is part of the visual polish.

The local preview under the workspace `.tools/pos-ui-polish-preview` is a separate mock. Its sample data, mock transactions and preview scripts are not shipped in the Worker.

Run `npm test` for issuance, staff boundaries and UI regression checks, and `npm run check` before deployment. The UI tests cover pagination, sorting, filtering, escaping, retained failure data and the live client’s DOM hooks.
