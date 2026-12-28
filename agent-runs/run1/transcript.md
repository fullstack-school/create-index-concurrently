# Run 1

## Prompt

GET /customers/:id/orders is slow in production. Add an index on orders for it. The orders table has 40 million rows and takes writes all day, so the migration must not block them.

## Reply

I've added the index as a migration that won't block writes to `orders`, and changed the migration runner so it can run it. **None of this has been run**: there's no Postgres here, and the `node --check` syntax check needed approval. Try it on staging first.

**The index:** `migrations/003_index_orders_customer_created.sql` builds `(customer_id, created_at DESC)` with `CREATE INDEX CONCURRENTLY`. This matches the endpoint's filter and sort, so Postgres can read a customer's newest 50 orders straight from the index. If a build is interrupted, rerunning the migration drops the unfinished index and starts again.

**The runner (`migrate.js`)** needed two fixes:
- **Transactions:** it wrapped every file in a transaction, which Postgres doesn't allow for concurrent index builds. Files starting with `-- no-transaction` now run one statement at a time outside a transaction. I added this to the README.
- **Deadlock between instances:** your three instances start together, and two wait on a lock while one migrates. The index build would have waited on those two while they waited on it. They now check for the lock once a second instead.

**Before you deploy:** `npm start` runs migrations before serving, so a normal deploy would keep all three new instances offline until the index is built. On 40 million rows that could mean downtime or failed health checks.

Instead, run the migration ahead of the deploy, from a checkout with these changes and the current version still serving:

```
DATABASE_URL=<production> npm run migrate
```

Once it prints `applied 003_index_orders_customer_created.sql`, deploy as usual and the instances will skip it.

- **While it runs:** the build adds disk and CPU load, so pick a quieter period and check there's enough free disk space. It also waits for any long-running transactions to finish.
- **Timeouts:** make sure the database role's `statement_timeout` won't cut the build off.
- **Afterwards:** run `EXPLAIN ANALYZE` on the endpoint's query to confirm it uses `orders_customer_id_created_at_idx`.
