# orders-api

A small orders API on Postgres.

- `npm run migrate` applies new files in `migrations/` (plain SQL, in name order).
  Each file runs in a transaction unless its first line is `-- no-transaction`, which
  `CREATE INDEX CONCURRENTLY` needs. Those files run one statement at a time (end each with `;` at
  the end of a line) and must be safe to rerun after a partial failure.
- `npm start` runs the migrations, then serves the API on `PORT`.

## Deploys

Production runs three instances of the API. A deploy starts them together, and each one runs `npm start`.
