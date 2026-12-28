import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { FAST, type Postgres, ROWS, startPostgres, VERSIONS } from '../src/postgres.ts';
import { INDEX, insertsDuring } from '../src/writes.ts';

for (const version of VERSIONS) {
  describe(`inserts during an index build on Postgres ${version}`, () => {
    let server: Postgres;
    before(async () => {
      server = await startPostgres(version, FAST);
      await server.seed('big', ROWS);
    });
    after(() => server.stop());

    it('a plain CREATE INDEX holds an insert for most of the build', async () => {
      const r = await insertsDuring(await server.copy('big'), `create index ${INDEX}`);
      assert.ok(r.longestMs > r.buildMs * 0.6, JSON.stringify(r));
    });

    it('CREATE INDEX CONCURRENTLY never holds one for a quarter of the build', async () => {
      const r = await insertsDuring(await server.copy('big'), `create index concurrently ${INDEX}`);
      assert.ok(r.longestMs < r.buildMs / 4, JSON.stringify(r));
      assert.ok(r.inserts > 20, JSON.stringify(r));
    });
  });
}
