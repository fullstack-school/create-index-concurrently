// Applies every migrations/*.sql file not yet in schema_migrations, in name order.
// Each file runs in a transaction, unless its first line is `-- no-transaction` (needed for
// CREATE INDEX CONCURRENTLY). Those files run one statement at a time, split on line-ending
// semicolons, and must be safe to re-run from the top after a partial failure.
import { readdir, readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';

const LOCK_KEY = 7203115; // arbitrary, but must be the same for every instance

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

// Instances start together, so only one may migrate at a time; the lock is released on disconnect.
// Poll rather than block in pg_advisory_lock(): a blocked call holds a snapshot that
// CREATE INDEX CONCURRENTLY waits for, which would deadlock.
while (!(await client.query('SELECT pg_try_advisory_lock($1) AS locked', [LOCK_KEY])).rows[0].locked) {
  await sleep(1000);
}

await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)');
const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
for (const file of (await readdir('migrations')).filter((f) => f.endsWith('.sql')).sort()) {
  if (done.has(file)) continue;
  const sql = await readFile(`migrations/${file}`, 'utf8');
  if (sql.split('\n', 1)[0].trim() === '-- no-transaction') {
    // Sent separately because Postgres runs a multi-statement query as one implicit transaction.
    for (const statement of sql.split(/;[ \t]*\r?$/m).filter((s) => s.trim())) {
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
