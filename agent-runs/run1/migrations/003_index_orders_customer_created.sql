-- no-transaction
-- Serves listOrders: WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50.
-- An interrupted concurrent build leaves an invalid index behind, so drop it before retrying.
DROP INDEX CONCURRENTLY IF EXISTS orders_customer_id_created_at_idx;
CREATE INDEX CONCURRENTLY orders_customer_id_created_at_idx ON orders (customer_id, created_at DESC);
