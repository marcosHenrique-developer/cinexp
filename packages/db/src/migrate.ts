import { resolve } from 'node:path';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { createDb } from './client';
import { REPO_ROOT } from './env';

const { db, client } = createDb();
await migrate(db, { migrationsFolder: resolve(REPO_ROOT, 'packages/db/drizzle') });
await client.end();
console.log('Migrations aplicadas.');
