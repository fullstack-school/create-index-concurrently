import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres19 from 'embedded-postgres';
import EmbeddedPostgres18 from 'embedded-postgres-18';
import pg from 'pg';

export type Version = '18' | '19';
export const VERSIONS: Version[] = ['18', '19'];
/** For the tests: a throwaway server needn't survive a crash, and seeds faster. */
export const FAST = ['-c', 'fsync=off', '-c', 'full_page_writes=off', '-c', 'max_wal_size=8GB'];
export const ROWS = Number(process.env.ROWS ?? 3_000_000);

function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

/** Runs one query on its own connection and returns the rows. */
// biome-ignore lint/suspicious/noExplicitAny: rows of whatever the caller asked for
export async function query<T = any>(url: string, sql: string, params: unknown[] = []) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
}

/** A real Postgres server, no Docker. Tries again if the port is taken between the check and the start. */
export async function startPostgres(
  version: Version,
  flags: string[] = [],
  tries = 3,
): Promise<Postgres> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await startOnce(version, flags);
    } catch (err) {
      if (attempt >= tries) throw err;
    }
  }
}

async function startOnce(version: Version, flags: string[]) {
  const dir = await mkdtemp(join(tmpdir(), 'cic-pg-'));
  const port = await freePort();
  const Server = version === '18' ? EmbeddedPostgres18 : EmbeddedPostgres19;
  const server = new Server({
    databaseDir: join(dir, 'data'),
    user: 'postgres',
    password: 'postgres',
    port,
    persistent: false,
    postgresFlags: flags,
    onLog: () => {},
    onError: () => {},
  });
  try {
    await server.initialise();
    await server.start();
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
  const url = (db: string) => `postgres://postgres:postgres@127.0.0.1:${port}/${db}`;
  let copies = 0;

  return {
    /** Fills a template with `rows` orders. Migrations 001 and 002 are recorded, 003 is pending. */
    async seed(name: string, rows: number) {
      await query(url('postgres'), `create database ${name}`);
      for (const f of ['001_create_customers.sql', '002_create_orders.sql']) {
        await query(url(name), await readFile(`${import.meta.dirname}/../migrations/${f}`, 'utf8'));
      }
      await query(
        url(name),
        `set session_replication_role = replica;
         insert into customers (email) select 'c' || i || '@example.com' from generate_series(1, 1000) i;
         insert into orders (customer_id, total_cents) select 1 + i % 1000, 1000 from generate_series(1, ${rows}) i;
         create table schema_migrations (name text primary key);
         insert into schema_migrations values ('001_create_customers.sql'), ('002_create_orders.sql');`,
      );
      await query(url(name), 'vacuum analyze orders');
    },
    /** A fresh copy of a seeded template. */
    async copy(template: string) {
      const name = `${template}_${++copies}`;
      await query(
        url('postgres'),
        `create database ${name} template ${template} strategy file_copy`,
      );
      return url(name);
    },
    async drop(copy: string) {
      await query(url('postgres'), `drop database ${new URL(copy).pathname.slice(1)} with (force)`);
    },
    /** Stop flushing to disk, once the timings are done: the races only need the outcome. */
    async stopFlushing() {
      await query(url('postgres'), 'alter system set fsync = off');
      await query(url('postgres'), 'select pg_reload_conf()');
    },
    async version() {
      return (await query(url('postgres'), 'show server_version'))[0].server_version as string;
    },
    async stop() {
      await server.stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export type Postgres = Awaited<ReturnType<typeof startOnce>>;
