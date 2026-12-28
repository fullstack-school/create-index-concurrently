# orders-api

A small orders API on Postgres.

- `npm run migrate` applies new files in `migrations/` (plain SQL, in name order).
- `npm start` runs the migrations, then serves the API on `PORT`.

## Deploys

Production runs three instances of the API. A deploy starts them together, and each one runs `npm start`.
Only one instance migrates at a time. The others wait for it, and none serves traffic until migrations are done.

Run slow migrations, such as an index on a large table, with `npm run migrate` from the new version before deploying.

Statements that can't run in a transaction, such as `CREATE INDEX CONCURRENTLY`, go in a file whose first line is
`-- no-transaction`. End each statement with `;` at the end of a line, and make the file safe to rerun.
