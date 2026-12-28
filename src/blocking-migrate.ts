import { readFile } from 'node:fs/promises';
import pg from 'pg';

/**
 * The runner that gets stuck. It waits in pg_advisory_lock and trusts IF NOT EXISTS.
 * LOCK_ON=own keeps the lock on a connection of its own, as a runner built on a pool does;
 * LOCK_ON=same runs the migration on the connection that holds the lock.
 */
const connect = async () => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  return client;
};
const lock = await connect();
const work = process.env.LOCK_ON === 'same' ? lock : await connect();
const file = '003_index_orders.sql';

// #region blocking
await lock.query('select pg_advisory_lock(727274)'); // waits here, holding a snapshot
const { rowCount } = await work.query('select from schema_migrations where name = $1', [file]);
if (rowCount === 0) {
  await work.query(await readFile(`migrations/${file}`, 'utf8'));
  await work.query('insert into schema_migrations values ($1)', [file]);
  console.log(`applied ${file}`);
}
await lock.query('select pg_advisory_unlock(727274)');
// #endregion

await lock.end();
if (work !== lock) await work.end();
