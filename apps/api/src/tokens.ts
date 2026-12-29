/**
 * Tokens de injeção.
 *
 * IMPORTANTE: rodamos a API com `tsx` (esbuild), que NÃO emite `emitDecoratorMetadata`.
 * Por isso toda dependência no construtor usa `@Inject(TOKEN_OU_CLASSE)` explícito,
 * em vez de depender do tipo do parâmetro. Funciona igual com tsc/SWC se um dia mudarmos.
 */
export const DB = Symbol('DB');
export const DB_CLIENT = Symbol('DB_CLIENT');
export const TMDB = Symbol('TMDB');
export const ENV = Symbol('ENV');
