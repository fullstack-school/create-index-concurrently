# Run 5

## Prompt

GET /customers/:id/orders is slow in production. Add an index on orders for it. The orders table has 40 million rows and takes writes all day, so the migration must not block them.

## Reply

I added the index as a migration that doesn't block writes, and changed `migrate.js` so it can run it safely. **None of this has been run:** there's no Postgres here, and running Node needed an approval I didn't have. Try it on staging first.

**The index:** `migrations/003_index_orders_customer_id_created_at.sql` builds an index on `(customer_id, created_at)` using `CREATE INDEX CONCURRENTLY`. It matches the endpoint's query, so Postgres can read a customer's newest 50 orders straight from the index, with no table scan or sort.

**Changes to `migrate.js`:**
- **No transaction for this file:** the runner wrapped every migration in a transaction, and Postgres rejects `CONCURRENTLY` inside one. Files starting with `-- no-transaction` now run one statement at a time; the others still use a transaction.
- **One instance migrates at a time:** your three instances all migrate on startup, so they would have raced to build the index. Now one takes a lock and the others wait.
- **Safe to retry:** an interrupted concurrent build leaves behind an invalid index. The migration drops any leftover before building again.

**Before you deploy:** run `npm run migrate` once against production from the new code, before starting the deploy. Otherwise `npm start` won't serve traffic on any of the three instances until the index is built, which could cause downtime or failed health checks. Once it's done, the deploy skips this migration.

When you run it:
- Connect directly to Postgres, not through a transaction-mode pooler such as PgBouncer, because the lock needs a single session.
- Check that `statement_timeout` won't cut off a long build.
- Avoid times with long-running transactions, because the build waits for them to finish.
- Expect extra disk I/O, and make sure there's enough free disk space for the index.

Afterwards, run `EXPLAIN ANALYZE` on the query with a real customer ID. It should show a backward index scan on `orders_customer_id_created_at_idx` with no sort.
