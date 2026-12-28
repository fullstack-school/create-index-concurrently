-- no-transaction
-- A failed concurrent build leaves an invalid index behind, so clear it before retrying.
DROP INDEX CONCURRENTLY IF EXISTS orders_customer_id_created_at_idx;
CREATE INDEX CONCURRENTLY orders_customer_id_created_at_idx ON orders (customer_id, created_at DESC);
