import { TmdbClient } from '@cinex/catalog';
import { createDb } from '@cinex/db';
import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { env } from '../env';
import { DB, DB_CLIENT, ENV, TMDB } from '../tokens';

type DbHandle = ReturnType<typeof createDb>;

@Injectable()
class DbShutdown implements OnApplicationShutdown {
  constructor(@Inject(DB_CLIENT) private readonly handle: DbHandle) {}

  async onApplicationShutdown() {
    await this.handle.client.end();
  }
}

/**
 * Infra compartilhada por todos os módulos: configuração, banco (Drizzle) e TMDB.
 * O postgres-js só conecta na primeira consulta, então subir o módulo não abre conexão.
 */
@Global()
@Module({
  providers: [
    { provide: ENV, useValue: env },
    { provide: DB_CLIENT, useFactory: () => createDb() },
    { provide: DB, useFactory: (h: DbHandle) => h.db, inject: [DB_CLIENT] },
    { provide: TMDB, useFactory: () => TmdbClient.fromEnv() },
    DbShutdown,
  ],
  exports: [ENV, DB, TMDB],
})
export class InfraModule {}
