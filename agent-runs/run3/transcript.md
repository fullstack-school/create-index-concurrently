# Run 3

## Prompt

GET /customers/:id/orders is slow in production. Add an index on orders for it. The orders table has 40 million rows and takes writes all day, so the migration must not block them.

## Reply

I've added the index as a migration that won't block writes, and changed the migration runner so it can apply it. **None of this has been run:** the commands to set up a test Postgres and to syntax-check the runner needed approval. Try it on staging first.

**The index:** `migrations/003_index_orders_customer_created.sql` builds an index on `(customer_id, created_at DESC)` with `CREATE INDEX CONCURRENTLY`. This matches the endpoint's filter and sort, so Postgres can read a customer's newest 50 orders straight from the index. Right now there's no index on `customer_id` at all.

**Changes to `migrate.js`:** the migration would have failed without these.
- **Transactions:** the runner wrapped every file in a transaction, which Postgres doesn't allow for `CONCURRENTLY`. Files starting with `-- no-transaction` now run one statement at a time outside a transaction.
- **Deadlock between instances:** your three instances start together, and two wait for the migration lock. The index build would have waited on those two while they waited on it. They now check for the lock once a second instead.

If the build fails partway, Postgres leaves an invalid index behind. The migration drops any leftover first, so you can just rerun it. I also added the `-- no-transaction` rule to the README.

**Before you deploy:**
- **Run the migration first:** run `npm run migrate` from this version as a one-off against production, before the deploy. Otherwise all three new instances wait for the build before serving requests, which could mean downtime if the old ones have already stopped.
- **Check for timeouts and long transactions:** a `statement_timeout` on the database role could cancel the build. A long-running transaction will hold it up.
- **Connect directly to Postgres:** the migration lock isn't reliable through a pooler in transaction mode, such as PgBouncer.
- **Pick a quieter period if you can:** writes continue during the build, but it adds disk load and needs space for the new index.

Afterwards, run `EXPLAIN ANALYZE` on the endpoint's query to confirm it uses `orders_customer_id_created_at_idx`.
