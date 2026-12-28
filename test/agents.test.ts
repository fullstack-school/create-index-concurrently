import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { FAST, type Postgres, ROWS, startPostgres, VERSIONS } from '../src/postgres.ts';
import { agentRun, race } from '../src/race.ts';

for (const version of VERSIONS) {
  describe(`three instances of each Claude Code run on Postgres ${version}`, () => {
    let server: Postgres;
    before(async () => {
      server = await startPostgres(version, FAST);
      await server.seed('big', ROWS);
    });
    after(() => server.stop());

    for (const run of [1, 2, 3, 4, 5, 6]) {
      it(`run ${run}, as written: every instance finishes and the index is valid`, async () => {
        const { exits, index, recorded } = await race(await server.copy('big'), agentRun(run), 3);
        assert.deepEqual(
          exits.map((e) => e.exit),
          [0, 0, 0],
          exits.map((e) => e.output).join(),
        );
        assert.deepEqual([index?.valid, recorded], [true, true]);
      });
    }
  });
}
