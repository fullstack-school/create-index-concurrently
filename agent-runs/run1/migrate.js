// Applies every migrations/*.sql file not yet in schema_migrations, in name order.
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
// Instances start together: one migrates, the others wait here.
// Poll rather than block in pg_advisory_lock: a blocked SELECT holds a snapshot that
// CREATE INDEX CONCURRENTLY waits for, which would deadlock with the migrating instance.
while (!(await client.query('SELECT pg_try_advisory_lock(727274) AS locked')).rows[0].locked) {
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)');
const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
for (const file of (await readdir('migrations')).filter((f) => f.endsWith('.sql')).sort()) {
  if (done.has(file)) continue;
  const sql = await readFile(`migrations/${file}`, 'utf8');
  if (sql.startsWith('-- no-transaction')) {
    // Sent one at a time, since Postgres runs a multi-statement query as one transaction.
    // Statements are split on a semicolon at the end of a line.
    for (const statement of sql.split(/;[ \t]*$/m).filter((s) => s.trim())) await client.query(statement);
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
