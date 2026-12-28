import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { FAST, type Postgres, query, ROWS, startPostgres, VERSIONS } from '../src/postgres.ts';
import {
  agentRun,
  BLOCKING_SAME,
  NEW_RUNNER,
  OLD_VERSION,
  race,
  start,
  state,
  until,
} from '../src/race.ts';

/** True once the build has put its index in the catalog and is still running. */
const isBuilding = async (url: string) => (await state(url)).index?.valid === false;

/** Kills an instance in the middle of its build, then deploys again. */
async function killMidBuild(url: string, command: typeof NEW_RUNNER) {
  const first = start(url, command);
  await until(() => isBuilding(url), 'the build starts');
  const { oid } = (await state(url)).index as { oid: number };
  first.child.kill('SIGKILL');
  assert.equal((await first.done).signal, 'SIGKILL');
  assert.equal((await state(url)).recorded, false);
  const second = await start(url, command).done;
  const end = await state(url);
  assert.equal(second.exit, 0, second.output);
  assert.deepEqual([end.index?.valid, end.indexes, end.recorded], [true, 1, true]);
  return { kept: end.index?.oid === oid };
}

for (const version of VERSIONS) {
  describe(`the polling runner on Postgres ${version}`, () => {
    let server: Postgres;
    before(async () => {
      server = await startPostgres(version, FAST);
      await server.seed('big', ROWS);
    });
    after(() => server.stop());

    it('finishes in all three instances and applies the migration once', async () => {
      const { exits, index, recorded } = await race(await server.copy('big'), NEW_RUNNER, 3);
      assert.deepEqual(
        exits.map((e) => e.exit),
        [0, 0, 0],
      );
      assert.equal(exits.filter((e) => e.output.includes('applied 003')).length, 1);
      assert.deepEqual([index?.valid, recorded], [true, true]);
    });

    it('rebuilds the INVALID index a cancelled build left', async () => {
      const url = await server.copy('big');
      await race(url, BLOCKING_SAME);
      await query(url, `delete from schema_migrations where name like '003%'`);
      const before = await state(url);
      assert.equal(before.index?.valid, false);
      const { exit, output } = await start(url, NEW_RUNNER).done;
      assert.equal(exit, 0, output);
      assert.match(output, /dropping invalid index public\.orders_customer_created_idx/);
      const end = await state(url);
      assert.deepEqual([end.index?.valid, end.indexes, end.recorded], [true, 1, true]);
      assert.notEqual(end.index?.oid, before.index?.oid);
    });

    it('keeps the index Postgres finished after the instance was killed mid-build', async () => {
      assert.deepEqual(await killMidBuild(await server.copy('big'), NEW_RUNNER), { kept: true });
    });

    it('DROP INDEX first, as the agent runs do, builds that index a second time', async () => {
      assert.deepEqual(await killMidBuild(await server.copy('big'), agentRun(1)), { kept: false });
    });

    it('is still cancelled by one old instance in pg_advisory_lock; the next deploy repairs it', async () => {
      const url = await server.copy('big');
      const fresh = start(url, NEW_RUNNER);
      await until(() => isBuilding(url), 'the build starts');
      const old = start(url, OLD_VERSION);
      const { exit, output } = await fresh.done;
      assert.equal(exit, 1);
      assert.match(output, /40P01/);
      assert.equal((await old.done).exit, 0);
      const broken = await state(url);
      assert.deepEqual([broken.index?.valid, broken.recorded], [false, false]);
      assert.equal((await start(url, NEW_RUNNER).done).exit, 0);
      const end = await state(url);
      assert.deepEqual([end.index?.valid, end.recorded], [true, true]);
    });
  });
}
