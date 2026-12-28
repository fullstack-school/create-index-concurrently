import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { FAST, type Postgres, query, ROWS, startPostgres, VERSIONS } from '../src/postgres.ts';
import { start, state } from '../src/race.ts';
import { PRISMA_DEPLOY, prisma, raceTool } from '../src/tools.ts';

for (const version of VERSIONS) {
  describe(`two instances of a migration tool on Postgres ${version}`, () => {
    let server: Postgres;
    before(async () => {
      server = await startPostgres(version, FAST);
      await server.seed('big', ROWS);
    });
    after(() => server.stop());

    it('Prisma 7: both fail, the index is INVALID and the next deploy is refused until you resolve it', async () => {
      const url = await server.copy('big');
      const { exits, index } = await raceTool(url, 'prisma');
      assert.deepEqual(
        exits.map((e) => e.exit),
        [1, 1],
      );
      const all = exits.map((e) => e.output).join('\n');
      assert.match(all, /40P01/);
      assert.match(all, /P3009/);
      assert.equal(index?.valid, false);
      const next = await start(url, PRISMA_DEPLOY).done;
      assert.equal(next.exit, 1);
      assert.match(next.output, /P3009/);

      // The way out: drop the index, mark the migration rolled back, deploy once.
      await query(url, 'drop index concurrently orders_customer_created_idx');
      assert.equal(
        (await start(url, prisma('migrate', 'resolve', '--rolled-back', '1_index')).done).exit,
        0,
      );
      assert.equal((await start(url, PRISMA_DEPLOY).done).exit, 0);
      assert.equal((await state(url)).index?.valid, true);
    });

    it('node-pg-migrate, wait: one fails, the other records an INVALID index as migrated', async () => {
      const url = await server.copy('big');
      const { exits, index } = await raceTool(url, 'node-pg-migrate wait');
      assert.deepEqual(exits.map((e) => e.exit).sort(), [0, 1]);
      assert.match(exits.map((e) => e.output).join('\n'), /deadlock detected/);
      assert.equal(index?.valid, false);
      assert.equal((await query(url, 'select from pgmigrations')).length, 1);
    });

    it('node-pg-migrate, fail (the default): the index is valid, the second instance exits 1', async () => {
      const { exits, index } = await raceTool(await server.copy('big'), 'node-pg-migrate fail');
      assert.deepEqual(exits.map((e) => e.exit).sort(), [0, 1]);
      assert.match(exits.map((e) => e.output).join('\n'), /Another migration is already running/);
      assert.equal(index?.valid, true);
    });

    it('Drizzle: both fail, one with 25001, and there is no index', async () => {
      const { exits, index } = await raceTool(await server.copy('big'), 'drizzle');
      assert.deepEqual(
        exits.map((e) => e.exit),
        [1, 1],
      );
      // The other can also trip over the first one creating Drizzle's own schema (23505).
      assert.match(
        exits.map((e) => e.output).join('\n'),
        /25001 CREATE INDEX CONCURRENTLY cannot run/,
      );
      assert.equal(index, null);
    });
  });
}
