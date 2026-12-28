export const up = (pgm) => {
  pgm.noTransaction();
  pgm.createIndex('orders', ['customer_id', 'created_at'], {
    name: 'orders_customer_created_idx',
    concurrently: true,
    ifNotExists: true,
  });
};
