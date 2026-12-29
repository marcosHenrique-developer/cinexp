import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Raiz do monorepo (onde fica o .env compartilhado por api e worker). */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

let loaded = false;

/** Carrega o .env da raiz uma única vez. Variáveis já definidas no ambiente têm prioridade. */
export function loadEnv(): void {
  if (loaded) return;
  loaded = true;
  const file = resolve(REPO_ROOT, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

export function requireEnv(name: string): string {
  loadEnv();
  const value = process.env[name];
  if (!value) throw new Error(`Variável de ambiente ${name} não definida (veja .env.example)`);
  return value;
}
