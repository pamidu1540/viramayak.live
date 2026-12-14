# Seat metadata schema upgrade

Migration 0017 adds nullable TEXT columns `orders.seat_numbers_json` and
`issued_tickets.seat_number`. Existing databases may already contain these
columns from an earlier manual preparation. Do not apply the raw ALTER statements
to such a database.

For a fresh database, apply the full migration set normally:

```sh
npx wrangler d1 migrations apply viramayak-db --local
```

For an existing database with migrations 0001–0016 recorded, inspect first:

```sh
node scripts/prepare-seat-schema.cjs --local
```

The command is read-only by default. It checks migration history and column types
and reports its additive plan. To apply the inspected plan:

```sh
node scripts/prepare-seat-schema.cjs --local --apply
npx wrangler d1 migrations apply viramayak-db --local
```

For a separately authorized production rollout, replace `--local` with `--remote`
after confirming the configured database is `viramayak-db` and retaining a D1
recovery point/export. Run only one schema preparation at a time. No rows are
rewritten or deleted. The helper adds only missing columns, validates both, and
then records migration 0017. Repeating it after an interruption is safe. Unexpected
types or a recorded migration whose columns are missing stop the preparation.

The columns are backward compatible with both the old and fixed Workers. Do not
drop them during a code rollback. `npm test` exercises fresh, partial, existing,
repeated and interrupted preparations with synthetic SQLite data.

Migration 0018 adds the isolated `order_revocations` request table and its trigger.
Install it before activating the fixed workspace revocation script or replacing
the operator binary. Ordinary revocations then use one request INSERT through
Wrangler `--command`; the trigger applies or rolls back the entire transition.
No D1 file import is used for a business revocation. The schema migration itself
should run in a brief planned maintenance window, as with other D1 migrations.
The new table/trigger do not change existing Worker requests or order rows merely
by being installed. Preserve them during a code rollback.

`scripts/repair-legacy-revoked-inventory.sql` is a separately reviewable repair for
previously approved revocations with no release journal, tickets, or assigned
seats. Run its one INSERT through `--command`, after reviewing affected rows and
approving the production repair. It preserves order history, validates normalized
quantities and capacity, and records credits once. Repeat execution has no effect.
