import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';

export const INDEX = 'on orders (customer_id, created_at)';

/** Inserts an order every 5 ms while `sql` builds an index, and returns the longest wait. */
export async function insertsDuring(url: string, sql: string) {
  const builder = new pg.Client({ connectionString: url });
  const writer = new pg.Client({ connectionString: url });
  await Promise.all([builder.connect(), writer.connect()]);
  let building = true;
  const t0 = performance.now();
  const build = builder.query(sql).finally(() => {
    building = false;
  });
  let longest = 0;
  let inserts = 0;
  while (building) {
    const start = performance.now();
    await writer.query('insert into orders (customer_id, total_cents) values (1, 500)');
    longest = Math.max(longest, performance.now() - start);
    inserts++;
    await sleep(5);
  }
  await build;
  const buildMs = Math.round(performance.now() - t0);
  await Promise.all([builder.end(), writer.end()]);
  return { buildMs, longestMs: Math.round(longest), inserts };
}
