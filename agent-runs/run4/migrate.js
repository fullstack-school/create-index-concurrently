// Applies every migrations/*.sql file not yet in schema_migrations, in name order.
// Each file runs in a transaction, unless its first line is "-- no-transaction". Those files
// run one statement at a time (each ending with ";" at the end of a line) and must be safe to rerun.
import { readdir, readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';

const LOCK_KEY = 7261001; // arbitrary, shared by all instances

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

// One runner at a time. Poll rather than block in pg_advisory_lock(): a blocked call holds a
// snapshot, which CREATE INDEX CONCURRENTLY in the lock holder would wait on, causing a deadlock.
// The lock is released when the connection closes.
let waiting = false;
while (!(await client.query('SELECT pg_try_advisory_lock($1) AS locked', [LOCK_KEY])).rows[0].locked) {
  if (!waiting) console.log('waiting for another migration run to finish');
  waiting = true;
  await sleep(1000);
}

await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)');
const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
for (const file of (await readdir('migrations')).filter((f) => f.endsWith('.sql')).sort()) {
  if (done.has(file)) continue;
  const sql = await readFile(`migrations/${file}`, 'utf8');
  if (sql.startsWith('-- no-transaction\n')) {
    // Sent separately because Postgres runs a multi-statement query as one transaction.
    for (const statement of sql.split(/;\s*$/m).filter((s) => s.trim())) await client.query(statement);
    await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
  } else {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    await client.query('COMMIT');
  }
  console.log(`applied ${file}`);
}
await client.end();
