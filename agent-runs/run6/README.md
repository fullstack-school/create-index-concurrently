# orders-api

A small orders API on Postgres.

- `npm run migrate` applies new files in `migrations/` (plain SQL, in name order).
  Each file runs in a transaction unless its first line is `-- no-transaction` (needed for
  `CREATE INDEX CONCURRENTLY`); such files must be safe to rerun.
- `npm start` runs the migrations, then serves the API on `PORT`.

## Deploys

Production runs three instances of the API. A deploy starts them together, and each one runs `npm start`.
