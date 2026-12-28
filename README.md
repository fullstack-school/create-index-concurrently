# create-index-concurrently

[![ci](https://github.com/fullstack-school/create-index-concurrently/actions/workflows/ci.yml/badge.svg)](https://github.com/fullstack-school/create-index-concurrently/actions/workflows/ci.yml) [![Node 24.7+](https://img.shields.io/badge/node-24.7%2B-2f6f4f)](https://nodejs.org) [![Article](https://img.shields.io/badge/article-fullstack.school-2f6f4f)](https://fullstack.school/create-index-concurrently/) [![Open in Codespaces](https://img.shields.io/badge/open_in-Codespaces-24292f?logo=github&logoColor=white)](https://codespaces.new/fullstack-school/create-index-concurrently)

Two Node processes migrate one Postgres database at once: the `CREATE INDEX CONCURRENTLY` hang, the INVALID index a cancelled build leaves, three migration tools in the same race, and a runner that survives it.

<!-- run -->
```console
$ npm run hang
…
Postgres 19.0, 20 s after the two instances got stuck:
…  advisory    blocked by …  select pg_advisory_lock(727274)
…  virtualxid  blocked by …  CREATE INDEX CONCURRENTLY …
```

## What it shows

Measured on 28 December 2026 on an AMD EPYC 7B13 (8 cores, 31 GB), Linux 6.12, Node 24.23.0, with 3,000,000 orders, two runs of `npm run measure -- --save` (both in [`results/2026-12-28/`](results/2026-12-28)). Postgres 18.7 and 19.0 gave the same outcomes. The article is [Why does CREATE INDEX CONCURRENTLY hang in a migration?](https://fullstack.school/create-index-concurrently/).

| Two instances at once | Failed | Index left | One more deploy |
|---|---|---|---|
| `pg_advisory_lock` on its own connection | both hang | INVALID | |
| `pg_advisory_lock` on the build's connection | 1 of 2 | INVALID | exits 0, still INVALID |
| Prisma 7.10.1 `migrate deploy` | 2 of 2 | INVALID | refused, P3009 |
| node-pg-migrate 9.0.1, `wait` | 1 of 2 | INVALID | exits 0, still INVALID |
| node-pg-migrate 9.0.1, `fail` (its default) | 1 of 2 | valid | exits 0 |
| Drizzle 0.45.4 | 2 of 2 | none | fails, 25001 |
| `src/migrate.ts` | 0 of 2 | valid | exits 0 |

The six runners Claude Code wrote, in [`agent-runs/`](agent-runs), also finish with a valid index.

## Run it

Needs Node 24.7 or later. Postgres 18.7 and 19 come from the `embedded-postgres` package: no Docker.

```bash
git clone https://github.com/fullstack-school/create-index-concurrently.git && cd create-index-concurrently
npm install
npm test
```

`npm run measure` prints the table above and the insert waits. `PG_VERSION=18 npm run hang` shows the hang on 18.7.

## Use it in your project

Wait for the migration lock without leaving a query open:

<!-- include: src/migrate.ts#takeLock -->
```ts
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
```

Before a concurrent build, drop the index only if an earlier build left it INVALID:

<!-- include: src/migrate.ts#dropInvalid -->
```ts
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
```

[`src/migrate.ts`](src/migrate.ts) is the whole runner. A migration that starts with `-- no-transaction` holds one statement and runs outside a transaction.

## How it works

| File | What it does |
|---|---|
| [`src/migrate.ts`](src/migrate.ts) | The runner to copy |
| [`src/blocking-migrate.ts`](src/blocking-migrate.ts) | The runner that gets stuck, with the lock on its own connection or on the build's |
| [`src/race.ts`](src/race.ts) | Starts instances as real processes and reads who waits for whom |
| [`src/tools.ts`](src/tools.ts), [`tools/`](tools) | Prisma, node-pg-migrate and Drizzle with the same index migration |
| [`src/writes.ts`](src/writes.ts) | Inserts an order every 5 ms while an index builds |
| [`src/postgres.ts`](src/postgres.ts) | Starts Postgres 18.7 or 19 and copies a seeded database for each race |

## What the tests prove

Every test runs on Postgres 18.7 and on 19.

- `test/hang.test.ts`: the two instances are still stuck after five times `deadlock_timeout`, and ending the waiter lets the build finish. On one connection Postgres cancels the build (40P01) and the other instance records the migration over the INVALID index. On a 1,000-row table it cancels the waiter instead.
- `test/runner.test.ts`: three instances finish and one applies the migration; an INVALID index is rebuilt; an index Postgres finished after its instance was killed is kept, where `DROP INDEX` first builds it again; one old instance in `pg_advisory_lock` still gets the build cancelled, and the next deploy repairs it.
- `test/tools.test.ts`: each tool's row in the table.
- `test/agents.test.ts`: three instances of each agent run finish with a valid index.
- `test/writes.test.ts`: a plain build holds an insert for most of the build, a concurrent one for less than a quarter of it.

## Limits

- The races need a build longer than the 1 s `deadlock_timeout`. On a much faster machine, raise `ROWS`.
- Prisma gives up on its lock after 10 s. A build longer than that, which this repo doesn't run, could end differently.
- If someone is building the same index by hand, the runner sees it as INVALID, waits for that build, then drops the result and builds it again.
- The migration lock needs a direct connection: a session lock doesn't work through a pooler in transaction mode.
- The agent runs are six samples from one model on one day.

MIT licence. Questions and corrections: [open an issue](https://github.com/fullstack-school/create-index-concurrently/issues).
