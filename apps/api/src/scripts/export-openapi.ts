/**
 * Gera openapi.json sem subir o servidor. No app mobile:
 *   npx openapi-typescript ../cinex-api/openapi.json -o src/api/schema.d.ts
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT } from '@cinex/db';
import { createApp } from '../bootstrap';

// O banco só conecta na primeira consulta, então nada é acessado aqui.
const { app, document } = await createApp({ logger: false });
const file = resolve(REPO_ROOT, 'openapi.json');
writeFileSync(file, JSON.stringify(document, null, 2));
await app.close();
console.log(`OpenAPI salvo em ${file}`);
