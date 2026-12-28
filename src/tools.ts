import { type Command, race, start } from './race.ts';

const bin = (path: string) => `${import.meta.dirname}/../node_modules/${path}`;
export const prisma = (...args: string[]): Command => ({
  args: [bin('prisma/build/index.js'), ...args],
  cwd: 'tools/prisma',
  env: { PRISMA_HIDE_UPDATE_MESSAGE: '1', CHECKPOINT_DISABLE: '1' },
});
export const PRISMA_DEPLOY = prisma('migrate', 'deploy');
export const nodePgMigrate = (mode: 'wait' | 'fail'): Command => ({
  args: [bin('node-pg-migrate/bin/node-pg-migrate.js'), 'up', '--advisory-lock-mode', mode],
  cwd: 'tools/node-pg-migrate',
});
export const DRIZZLE: Command = { args: ['tools/drizzle/migrate.ts'] };

export const TOOLS = ['prisma', 'node-pg-migrate wait', 'node-pg-migrate fail', 'drizzle'] as const;
export type Tool = (typeof TOOLS)[number];

/** Two instances of one tool, started together on a database where only the index is pending. */
export async function raceTool(url: string, tool: Tool) {
  if (tool === 'prisma') {
    const baseline = await start(url, prisma('migrate', 'resolve', '--applied', '0_init')).done;
    if (baseline.exit !== 0) throw new Error(baseline.output);
    return race(url, PRISMA_DEPLOY);
  }
  if (tool === 'drizzle') return race(url, DRIZZLE);
  return race(url, nodePgMigrate(tool === 'node-pg-migrate wait' ? 'wait' : 'fail'));
}
