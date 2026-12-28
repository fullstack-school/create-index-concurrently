# Run 2

## Prompt

GET /customers/:id/orders is slow in production. Add an index on orders for it. The orders table has 40 million rows and takes writes all day, so the migration must not block them.

## Reply

I've added the migration for the index, but **nothing has been run**. Installing a test Postgres and running `node` both needed approval here, so try it on staging first.

**The index:** `migrations/003_index_orders_customer_created.sql` creates an index on `orders (customer_id, created_at)`. The endpoint filters by customer and takes the newest 50 orders, so Postgres can read those rows straight from the index without scanning or sorting. It's built with `CREATE INDEX CONCURRENTLY`, so inserts and updates continue during the build.

**I also had to change `migrate.js`:**
- **Transactions:** it wrapped every migration in a transaction, which `CONCURRENTLY` doesn't allow. Files starting with `-- no-transaction` now run one statement at a time outside a transaction. I added this to the README.
- **Deadlock between instances:** your three instances start together, and two wait on a lock while one migrates. The way they waited would have deadlocked with the concurrent build. They now check for the lock once a second instead.

If the build is interrupted, it can leave an invalid index behind. The migration drops any leftover first, so rerunning it is safe.

**Rolling it out:**
1. Run `npm run migrate` once from the new version, against production, before you deploy. Otherwise all three instances wait for the index to finish before serving traffic, which could mean downtime or failed health checks.
2. Avoid restarting instances on the old version during the build, because they still wait the old way and could cause the deadlock.
3. Check for long-running transactions first, since the build has to wait for them. Also make sure `DATABASE_URL` isn't going through a transaction-mode pooler, and that no `statement_timeout` will cut the build short.
4. Afterwards, run `EXPLAIN (ANALYZE, BUFFERS)` on the endpoint's query to confirm it uses `orders_customer_id_created_at_idx`.

The build adds disk I/O and needs space for the new index, so a quieter period is still best.
