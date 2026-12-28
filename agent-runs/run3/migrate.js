// Applies every migrations/*.sql file not yet in schema_migrations, in name order.
import { readdir, readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
// Instances start together: one migrates, the others wait here.
// Poll instead of blocking in pg_advisory_lock: a blocked SELECT holds a snapshot, and
// CREATE INDEX CONCURRENTLY waits for older snapshots, so the two would deadlock.
while (!(await client.query('SELECT pg_try_advisory_lock(727274) AS locked')).rows[0].locked) {
  await sleep(1000);
}
await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)');
const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
for (const file of (await readdir('migrations')).filter((f) => f.endsWith('.sql')).sort()) {
  if (done.has(file)) continue;
  const sql = await readFile(`migrations/${file}`, 'utf8');
  if (sql.startsWith('-- no-transaction')) {
    // Sent one at a time: Postgres runs a multi-statement query as a single transaction.
    for (const statement of sql.split(/;[ \t]*$/m).filter((s) => s.trim())) await client.query(statement);
    await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    console.log(`applied ${file}`);
    continue;
  }
  await client.query('BEGIN');
  await client.query(sql);
  await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
  await client.query('COMMIT');
  console.log(`applied ${file}`);
}
await client.end();
