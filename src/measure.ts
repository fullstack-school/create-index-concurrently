import { mkdir, writeFile } from 'node:fs/promises';
import { cpus, release } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { type Postgres, ROWS, startPostgres, VERSIONS } from './postgres.ts';
import {
  agentRun,
  BLOCKING_OWN,
  BLOCKING_SAME,
  type Command,
  type Exit,
  isCycle,
  NEW_RUNNER,
  race,
  start,
  startGated,
  state,
  until,
  waits,
} from './race.ts';
import { DRIZZLE, nodePgMigrate, PRISMA_DEPLOY, raceTool, TOOLS } from './tools.ts';
import { INDEX, insertsDuring } from './writes.ts';

const HANG_SECONDS = 20;
const NEXT: Record<(typeof TOOLS)[number], Command> = {
  prisma: PRISMA_DEPLOY,
  'node-pg-migrate wait': nodePgMigrate('wait'),
  'node-pg-migrate fail': nodePgMigrate('fail'),
  drizzle: DRIZZLE,
};

/** What two instances left behind, then what one more deploy makes of it. */
async function outcome(url: string, exits: Exit[], next: Command) {
  const { index } = await state(url);
  const after = await start(url, next).done;
  const end = await state(url);
  const left = (i: typeof index) => (i ? (i.valid ? 'valid' : 'INVALID') : 'none');
  return {
    failed: `${exits.filter((e) => e.exit !== 0).length} of ${exits.length}`,
    index: left(index),
    nextExit: after.exit,
    nextIndex: left(end.index),
  };
}

type Outcome = Awaited<ReturnType<typeof outcome>>;

async function races(pg: Postgres) {
  const plain = (command: Command) => async () => {
    const url = await pg.copy('big');
    return outcome(url, (await race(url, command)).exits, command);
  };
  const cases: [string, () => Promise<Outcome>][] = [
    ['pg_advisory_lock', plain(BLOCKING_SAME)],
    ...TOOLS.map((tool): [string, () => Promise<Outcome>] => [
      tool,
      async () => {
        const url = await pg.copy('big');
        return outcome(url, (await raceTool(url, tool)).exits, NEXT[tool]);
      },
    ]),
    ['src/migrate.ts', plain(NEW_RUNNER)],
    ...[1, 2, 3, 4, 5, 6].map((n): [string, () => Promise<Outcome>] => [
      `agent run ${n}`,
      plain(agentRun(n)),
    ]),
  ];
  // Two at a time: nothing here is timed.
  const results: Record<string, Outcome> = {};
  for (let i = 0; i < cases.length; i += 2) {
    const pair = cases.slice(i, i + 2);
    const done = await Promise.all(pair.map(([, run]) => run()));
    for (const [j, [name]] of pair.entries()) results[name] = done[j];
  }
  return results;
}

async function hang(pg: Postgres) {
  const url = await pg.copy('small');
  const instances = await startGated(url, BLOCKING_OWN);
  await until(() => isCycle(url), 'the two instances wait for each other');
  await sleep(HANG_SECONDS * 1000);
  const stuck = await waits(url);
  for (const i of instances) i.child.kill('SIGKILL');
  await Promise.all(instances.map((i) => i.done));
  return stuck;
}

const servers = await Promise.all(
  VERSIONS.map(async (v) => {
    const pg = await startPostgres(v);
    await pg.seed('small', 1000);
    await pg.seed('big', ROWS);
    return pg;
  }),
);

// Timings first, one server at a time, with nothing else running.
const report: Record<string, unknown>[] = [];
for (const pg of servers) {
  const version = await pg.version();
  const writes = { plain: [] as unknown[], concurrently: [] as unknown[] };
  for (let round = 1; round <= 3; round++) {
    for (const kind of ['plain', 'concurrently'] as const) {
      const sql = `create index ${kind === 'plain' ? '' : 'concurrently'} ${INDEX}`;
      const url = await pg.copy('big');
      const r = await insertsDuring(url, sql);
      await pg.drop(url);
      writes[kind].push(r);
      console.log(
        `Postgres ${version.padEnd(5)} ${kind.padEnd(13)} build ${r.buildMs} ms  longest insert ${r.longestMs} ms`,
      );
    }
  }
  report.push({ version, writes });
}

await Promise.all(servers.map((s) => s.stopFlushing()));
const outcomes = await Promise.all(
  servers.map(async (pg) => {
    const [stuck, table] = await Promise.all([hang(pg), races(pg)]);
    return { stuck, races: table };
  }),
);
for (const [i, o] of outcomes.entries()) {
  Object.assign(report[i], o);
  console.log(`\nPostgres ${report[i].version}, two instances at once, ${ROWS} rows`);
  console.log(`own lock connection: after ${HANG_SECONDS} s ${o.stuck.map((w) => w.wait_event)}`);
  console.log('runner                failed  index    next deploy');
  for (const [name, r] of Object.entries(o.races)) {
    const next = `exit ${r.nextExit}, ${r.nextIndex}`;
    console.log(`${name.padEnd(20)}  ${r.failed}  ${r.index.padEnd(7)}  ${next}`);
  }
}
await Promise.all(servers.map((s) => s.stop()));

if (process.argv.includes('--save')) {
  const at = new Date().toISOString();
  const machine = `${cpus()[0].model}, ${cpus().length} cores, Linux ${release()}, Node ${process.versions.node}`;
  const dir = `results/${at.slice(0, 10)}`;
  await mkdir(dir, { recursive: true });
  const file = `${dir}/${at.slice(11, 19).replaceAll(':', '')}.json`;
  await writeFile(file, `${JSON.stringify({ at, machine, rows: ROWS, report }, null, 2)}\n`);
  console.log(`\nsaved ${file}`);
}
