import { startPostgres, type Version } from './postgres.ts';
import { BLOCKING_OWN, isCycle, startGated, until, waits } from './race.ts';

// Two instances of the blocking runner, then what Postgres says about them SECONDS later.
const seconds = Number(process.env.SECONDS ?? 20);
const pg = await startPostgres((process.env.PG_VERSION ?? '19') as Version);
await pg.seed('small', 1000);
const url = await pg.copy('small');
const instances = await startGated(url, BLOCKING_OWN);
await until(() => isCycle(url), 'the two instances wait for each other');
await new Promise((r) => setTimeout(r, seconds * 1000));
console.log(`Postgres ${await pg.version()}, ${seconds} s after the two instances got stuck:`);
for (const w of await waits(url)) {
  const sql = w.query.replace(/^--.*\n/, '').replace(/ IF NOT EXISTS.*/s, ' …');
  console.log(`${w.pid}  ${w.wait_event.padEnd(10)}  blocked by ${w.blocked_by}  ${sql}`);
}
for (const i of instances) i.child.kill('SIGKILL');
await Promise.all(instances.map((i) => i.done));
await pg.stop();
