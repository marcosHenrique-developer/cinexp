import { loadEnv } from '@cinex/db';
import { z } from 'zod';

loadEnv();

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3333),
  HOST: z.string().default('0.0.0.0'),
  CORS_ORIGIN: z.string().default('*'),
  SUPABASE_URL: z.url().optional().or(z.literal('').transform(() => undefined)),
  /** Só para liberar username de conta apagada no Supabase. O login em si continua no JWKS. */
  SUPABASE_SECRET_KEY: z.string().min(1).optional().or(z.literal('').transform(() => undefined)),
  AUTH_DEV_MODE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

export type Env = z.infer<typeof schema>;
export const env: Env = schema.parse(process.env);
