import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { FAST, type Postgres, query, ROWS, startPostgres, VERSIONS } from '../src/postgres.ts';
import {
  BLOCKING_OWN,
  BLOCKING_SAME,
  isCycle,
  race,
  startGated,
  state,
  until,
  waits,
} from '../src/race.ts';

for (const version of VERSIONS) {
  describe(`two blocking instances on Postgres ${version}`, () => {
    let server: Postgres;
    before(async () => {
      server = await startPostgres(version, FAST);
      await server.seed('small', 1000);
      await server.seed('big', ROWS);
    });
    after(() => server.stop());

    it('hang for good when the lock has a connection of its own; ending the waiter frees the build', async () => {
      const url = await server.copy('small');
      const instances = await startGated(url, BLOCKING_OWN);
      await until(() => isCycle(url), 'the cycle');
      await sleep(5000); // five times deadlock_timeout
      assert.ok(await isCycle(url), 'still stuck, and no deadlock error');
      const [waiter, build] = await waits(url);
      assert.deepEqual(build.blocked_by, [waiter.pid]);
      assert.equal((await state(url)).index?.valid, false);

      await query(url, 'select pg_terminate_backend($1)', [waiter.pid]);
      const exits = (await Promise.all(instances.map((i) => i.done))).map((e) => e.exit).sort();
      assert.deepEqual(exits, [0, 1]);
      const end = await state(url);
      assert.deepEqual([end.index?.valid, end.recorded], [true, true]);
    });

    it('deadlock on one connection, and record the migration over an INVALID index', async () => {
      const { exits, index, recorded } = await race(await server.copy('big'), BLOCKING_SAME);
      const failed = exits.filter((e) => e.exit !== 0);
      assert.equal(failed.length, 1);
      assert.match(failed[0].output, /40P01/);
      assert.match(failed[0].output, /blocking-migrate/);
      assert.deepEqual([index?.valid, recorded], [false, true]);
    });

    it('on a small table the waiter is the one cancelled, and the index is fine', async () => {
      const url = await server.copy('small');
      const instances = await startGated(url, BLOCKING_SAME);
      const exits = await Promise.all(instances.map((i) => i.done));
      const { index, recorded } = await state(url);
      assert.deepEqual(exits.map((e) => e.exit).sort(), [0, 1]);
      assert.deepEqual([index?.valid, recorded], [true, true]);
    });
  });
}
