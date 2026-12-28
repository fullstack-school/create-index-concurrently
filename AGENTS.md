# AGENTS.md

Instructions for coding agents working in this repo. It is the example code for the fullstack.school
article "Why does CREATE INDEX CONCURRENTLY hang in a migration?" (https://fullstack.school/create-index-concurrently/).

- Node 24.7 or later runs the TypeScript in `src/` and `test/` directly: no build step. Imports use the
  `.ts` extension, and only type syntax Node can strip is allowed (`erasableSyntaxOnly`).
- `npm run check` runs the type check, Biome and the tests. Run it before you finish.
- The README is checked in CI against the fullstack.school README standard
  (https://github.com/fullstack-school/example-kit). Code blocks marked `<!-- include: file#region -->` are
  copied from the `#region` markers in the source: change the source, then run
  `npx --yes -p github:fullstack-school/example-kit check-readme --fix`.
- `pg` is the only runtime dependency. Prisma, node-pg-migrate and Drizzle are here to be raced (`src/tools.ts`).
- Files in `agent-runs/` are what each agent wrote. Never edit them.
