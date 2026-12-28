import { readdir, readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';

const LOCK_KEY = 727274; // any number, the same in every instance

// #region takeLock
/** Asks for the lock again and again. Between tries no query is open, so no snapshot is held. */
async function takeLock(client: pg.Client, giveUpAfterMs = 15 * 60_000) {
  const deadline = Date.now() + giveUpAfterMs;
  while (true) {
    const { rows } = await client.query('select pg_try_advisory_lock($1) as locked', [LOCK_KEY]);
    if (rows[0].locked) return;
    if (Date.now() > deadline) throw new Error('another instance still holds the migration lock');
    await sleep(500);
  }
}
// #endregion

// #region dropInvalid
/** Drops each index this migration names that an earlier build left INVALID. A valid one stays. */
async function dropInvalid(client: pg.Client, sql: string) {
  const { rows } = await client.query(`
    select c.relname as name, format('%I.%I', n.nspname, c.relname) as quoted
    from pg_index i
    join pg_class c on c.oid = i.indexrelid
    join pg_namespace n on n.oid = c.relnamespace
    where not i.indisvalid and c.relkind = 'i'`);
  for (const { name, quoted } of rows) {
    if (!new RegExp(`\\b${RegExp.escape(name)}\\b`, 'i').test(sql)) continue;
    console.log(`dropping invalid index ${quoted}`);
    await client.query(`drop index concurrently if exists ${quoted}`);
  }
}
// #endregion

// #region migrate
export async function migrate(url: string, dir = 'migrations') {
  // One connection for the lock and the migrations: if this process dies during a build, the
  // lock stays held until Postgres has finished with that build.
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await takeLock(client);
    await client.query('create table if not exists schema_migrations (name text primary key)');
    const { rows } = await client.query('select name from schema_migrations');
    const done = new Set(rows.map((r) => r.name));
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(file)) continue;
      const sql = await readFile(`${dir}/${file}`, 'utf8');
      const record = () => client.query('insert into schema_migrations values ($1)', [file]);
      if (sql.startsWith('-- no-transaction')) {
        await dropInvalid(client, sql);
        await client.query(sql); // one statement per file
        await record();
      } else {
        await client.query('begin');
        await client.query(sql);
        await record();
        await client.query('commit');
      }
      console.log(`applied ${file}`);
    }
  } finally {
    await client.end(); // releases the lock
  }
}
// #endregion

if (import.meta.main) await migrate(process.env.DATABASE_URL as string);
