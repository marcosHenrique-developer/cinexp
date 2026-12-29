import { defineConfig } from 'drizzle-kit';
import { requireEnv } from './src/env';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './drizzle',
  casing: 'snake_case',
  dbCredentials: { url: requireEnv('DATABASE_URL') },
});
