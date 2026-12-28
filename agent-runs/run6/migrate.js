// Applies every migrations/*.sql file not yet in schema_migrations, in name order.
// Each file runs in a transaction, unless its first line is "-- no-transaction". Those files run
// one statement at a time (each must end with ";" at the end of a line) and must be safe to rerun.
import { readdir, readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';

const LOCK_KEY = 7236401; // arbitrary, shared by every instance running migrations

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

// Instances start together, so only one may migrate at a time. Poll instead of blocking in
// pg_advisory_lock: a blocked waiter holds a snapshot that CREATE INDEX CONCURRENTLY waits for,
// which deadlocks. The lock is released when the connection closes.
while (!(await client.query('SELECT pg_try_advisory_lock($1) AS locked', [LOCK_KEY])).rows[0].locked) {
  await sleep(1000);
}

await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)');
const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
for (const file of (await readdir('migrations')).filter((f) => f.endsWith('.sql')).sort()) {
  if (done.has(file)) continue;
  const sql = await readFile(`migrations/${file}`, 'utf8');
  if (sql.split('\n', 1)[0].trim() === '-- no-transaction') {
    // Several statements in one query would share an implicit transaction.
    for (const statement of sql.split(/;[ \t\r]*$/m).filter((s) => s.trim())) {
      await client.query(statement);
    }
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
