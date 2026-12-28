# The six agent runs

Each `runN` folder is a copy of the app after one fresh Claude Code run: `claude -p` 2.1.358 with `claude-opus-5-6`
and `--permission-mode acceptEdits`, on 2026-12-28. The prompt and the reply, word for word, are in its `transcript.md`.

- `app-locked`: what runs 1 to 3 got. `migrate.js` waits in `pg_advisory_lock` and runs each file in a transaction.
- `app-unlocked`: what runs 4 to 6 got. The same runner with no lock.

Both READMEs say that three instances start together and that each one migrates.

| Run | Given | Waits for the lock with | Before the build |
|---|---|---|---|
| 1 | app-locked | `pg_try_advisory_lock`, once a second | `DROP INDEX CONCURRENTLY IF EXISTS` |
| 2 | app-locked | the same | the same |
| 3 | app-locked | the same | the same |
| 4 | app-unlocked | the same | the same |
| 5 | app-unlocked | the same | the same |
| 6 | app-unlocked | the same | the same |

No run could execute its own code: the shell commands needed an approval that headless mode didn't give.
