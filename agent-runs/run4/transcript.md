# Run 4

## Prompt

GET /customers/:id/orders is slow in production. Add an index on orders for it. The orders table has 40 million rows and takes writes all day, so the migration must not block them.

## Reply

I've added the index migration, but **nothing has been run yet**: installing a scratch Postgres and even a syntax check of `migrate.js` needed approval I didn't have. Run it against staging or a local Postgres before production.

**The index:** `migrations/003_index_orders_customer_created.sql` creates an index on `orders (customer_id, created_at DESC)`. That matches the endpoint's filter and sort, so Postgres can read the newest 50 orders straight from the index. It uses `CREATE INDEX CONCURRENTLY`, so inserts and updates continue during the build. If a build is interrupted, the next run drops the leftover invalid index and starts again.

**`migrate.js` also had to change:**
- **Transactions:** it wrapped every file in a transaction, and Postgres doesn't allow `CONCURRENTLY` inside one. Files whose first line is `-- no-transaction` now run one statement at a time outside a transaction.
- **Three instances at once:** your deploy starts three copies of the migration together. They now take turns using a Postgres advisory lock, so only one builds the index.

**Before you deploy:** run `npm run migrate` from the new version against production first. `npm start` only serves traffic once migrations finish, so otherwise all three new instances would be down until the build completes, or could fail their health checks. Once the migration has been applied, the deploy skips it.

**When you run it:**
- Avoid times with long-running transactions, because the build waits for them to finish.
- Check that the database role's `statement_timeout` won't cut the build short.
- Connect directly to Postgres, not through a transaction-mode pooler such as PgBouncer, because the lock needs a single session.
- Expect extra disk I/O, and make sure there's room for the new index.

Afterwards, run `EXPLAIN ANALYZE` on the query to confirm it uses `orders_customer_id_created_at_idx`. I added the deploy step and the `-- no-transaction` rule to the README.
