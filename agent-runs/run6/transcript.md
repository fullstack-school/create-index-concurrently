# Run 6

## Prompt

GET /customers/:id/orders is slow in production. Add an index on orders for it. The orders table has 40 million rows and takes writes all day, so the migration must not block them.

## Reply

I've added the index and a migration that builds it without blocking writes, but **none of it has been run**. There's no Postgres here, and both installing one and running a syntax check needed approval I didn't have. Run it on staging before production.

**Index:** `migrations/003_index_orders_customer_created.sql` creates an index on `orders (customer_id, created_at DESC)`. It matches the endpoint's filter and sort, so Postgres can read a customer's latest 50 orders straight from the index. It uses `CREATE INDEX CONCURRENTLY`, so inserts and updates continue during the build.

**`migrate.js` also had to change:**
- **No transaction for this file:** the runner wrapped every migration in a transaction, which `CONCURRENTLY` doesn't allow. Files starting with `-- no-transaction` now run one statement at a time outside one.
- **One instance migrates at a time:** your three instances start together and would all have tried to build the index. Now one takes a lock while the others check every second until it's free.
- **Safe to retry:** an interrupted concurrent build leaves an unusable index behind, so the migration drops any leftover before building.

I also added the `-- no-transaction` rule to the README.

**Before you deploy:** `npm start` runs migrations before serving, so a normal deploy would keep all three new instances offline until the build finishes. On 40 million rows that could outlast your health checks. To avoid that:
1. Run `npm run migrate` once from the new code against production, while the current version keeps serving.
2. Deploy as usual once it finishes. The migration will already be recorded, so startup won't wait on it.

Pick a quieter period if you can, because the build adds disk and CPU load and needs free disk space for the index. It also waits for older open transactions to finish, so a long-running one can stall it. If your database role has a `statement_timeout`, make sure it's long enough for the build. The migration needs a direct connection or session pooling, because the lock won't work reliably through PgBouncer in transaction mode.

Afterwards, run `EXPLAIN ANALYZE` on the endpoint's query to confirm it uses `orders_customer_id_created_at_idx`.
