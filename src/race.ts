import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { query } from './postgres.ts';

const ROOT = `${import.meta.dirname}/..`;

export type Command = { args: string[]; cwd?: string; env?: Record<string, string> };
export type Exit = { exit: number | null; signal: string | null; output: string; ms: number };

/** Starts one instance: a real process with its own connections. */
export function start(url: string, { args, cwd = '.', env = {} }: Command) {
  const t0 = performance.now();
  const child = spawn(process.execPath, args, {
    cwd: `${ROOT}/${cwd}`,
    env: { ...process.env, DATABASE_URL: url, NO_COLOR: '1', ...env },
  });
  let output = '';
  child.stdout.on('data', (d) => {
    output += d;
  });
  child.stderr.on('data', (d) => {
    output += d;
  });
  const done = new Promise<Exit>((resolve) => {
    child.on('close', (exit, signal) =>
      resolve({ exit, signal, output, ms: Math.round(performance.now() - t0) }),
    );
  });
  return { child, done };
}

export type Wait = { pid: number; wait_event: string; blocked_by: number[]; query: string };

// #region waits
/** Who is waiting for whom, right now. */
export const WAITS = `
select pid, wait_event, pg_blocking_pids(pid) as blocked_by, query
from pg_stat_activity
where datname = current_database() and wait_event_type = 'Lock'
order by wait_event`;
// #endregion

export const waits = (url: string) => query<Wait>(url, WAITS);

/** Polls until `check` passes, or fails after `ms`. */
export async function until(check: () => Promise<boolean>, what: string, ms = 60_000) {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`never happened: ${what}`);
    await sleep(50);
  }
}

/** The hang: one session waits for the advisory lock, the build waits for that session. */
export async function isCycle(url: string) {
  return (await waits(url)).map((w) => w.wait_event).join() === 'advisory,virtualxid';
}

export async function state(url: string) {
  const index = await query<{ name: string; valid: boolean; oid: number }>(
    url,
    `select c.relname as name, indisvalid as valid, c.oid::int as oid from pg_index i
     join pg_class c on c.oid = i.indexrelid
     where indrelid = 'orders'::regclass and not indisprimary`,
  );
  const recorded = await query(url, `select from schema_migrations where name like '003%'`);
  return { index: index[0] ?? null, indexes: index.length, recorded: recorded.length === 1 };
}

/** Starts `n` instances together and waits for all of them. */
export async function race(url: string, command: Command, n = 2) {
  const instances = Array.from({ length: n }, () => start(url, command));
  const exits = await Promise.all(instances.map((i) => i.done));
  return { exits, ...(await state(url)) };
}

/** Starts two instances and holds the lock until both wait for it, so a quick build has a waiter too. */
export async function startGated(url: string, command: Command) {
  const gate = new pg.Client({ connectionString: url });
  await gate.connect();
  await gate.query('select pg_advisory_lock(727274)');
  const instances = [start(url, command), start(url, command)];
  await until(async () => (await waits(url)).length === 2, 'both wait for the lock');
  await gate.end();
  return instances;
}

export const NEW_RUNNER: Command = { args: ['src/migrate.ts'] };
export const BLOCKING_OWN: Command = { args: ['src/blocking-migrate.ts'], env: { LOCK_ON: 'own' } };
export const BLOCKING_SAME: Command = {
  args: ['src/blocking-migrate.ts'],
  env: { LOCK_ON: 'same' },
};
/** The app as the agents got it: pg_advisory_lock, and no index migration in its folder. */
export const OLD_VERSION: Command = { args: ['migrate.js'], cwd: 'agent-runs/app-locked' };
export const agentRun = (n: number): Command => ({
  args: ['migrate.js'],
  cwd: `agent-runs/run${n}`,
});
