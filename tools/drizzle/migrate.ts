import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await migrate(drizzle(client), { migrationsFolder: `${import.meta.dirname}/migrations` });
  console.log('migrated');
} catch (err) {
  const cause = (err as { cause?: { code?: string; message?: string } }).cause;
  console.error(`${cause?.code} ${cause?.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
