import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { loadEnv, requireEnv } from './env';
import * as schema from './schema';

export function createDb(url = requireEnv('DATABASE_URL')) {
  loadEnv();
  // O pooler do Supabase em modo "transaction" não aceita prepared statements.
  const client = postgres(url, {
    prepare: process.env.DATABASE_POOLER !== 'true',
    onnotice: () => {}, // avisos do Postgres (ex.: "already exists, skipping") não são erros
  });
  const db = drizzle({ client, schema, casing: 'snake_case' });
  return { db, client };
}

export type Db = ReturnType<typeof createDb>['db'];
