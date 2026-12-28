-- no-transaction
-- CONCURRENTLY keeps writes to orders flowing during the build.
-- An interrupted build leaves an invalid index behind, so drop any leftover before retrying.
DROP INDEX CONCURRENTLY IF EXISTS orders_customer_id_created_at_idx;
CREATE INDEX CONCURRENTLY orders_customer_id_created_at_idx ON orders (customer_id, created_at DESC);
