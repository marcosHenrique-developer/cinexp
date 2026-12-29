/**
 * Transforma interações cruas (usuário curtiu filme X no instante T) no formato
 * que o treino consome: índices inteiros, históricos por usuário e um conjunto
 * de teste separado.
 *
 * Origem das interações:
 *  - MovieLens: nota >= 4.0 vira "curtiu"
 *  - Cinex: favoritos + notas >= 4.0
 */

export interface Interaction {
  /** "ml:123" pra usuários do MovieLens, "app:<uuid>" pros do Cinex. */
  userKey: string;
  /** id do filme no nosso banco (movies.id) */
  movieId: number;
  /** epoch em segundos */
  ts: number;
}

export interface TrainingSet {
  /** itemIndex -> movies.id. A posição 0 é reservada pro "filme desconhecido" (OOV). */
  movieIds: number[];
  indexOfMovie: Map<number, number>;
  userKeys: string[];
  /** Histórico de treino de cada usuário (índices de item, em ordem cronológica). */
  histories: Int32Array[];
  /** Pra avaliação: o último item curtido de alguns usuários, escondido do treino. */
  test: { user: number; target: number }[];
  /** Quantas vezes cada item aparece no treino (baseline de popularidade). */
  itemCounts: Int32Array;
}

export interface BuildOptions {
  /** Itens com menos interações que isso viram OOV (ruído). */
  minItemInteractions?: number;
  /**
   * Filmes curtidos por pelo menos esse número de usuários diferentes do Cinex
   * entram no vocabulário mesmo abaixo de minItemInteractions. Lançamentos não
   * estão no MovieLens: sem isso, precisariam de 5 curtidas no app pra ganhar
   * vetor próprio.
   */
  minAppItemInteractions?: number;
  /** Usuários com menos interações que isso são descartados. */
  minUserInteractions?: number;
  /** Fração dos usuários usada no teste. */
  testFraction?: number;
  seed?: number;
}

export function buildTrainingSet(interactions: readonly Interaction[], opts: BuildOptions = {}): TrainingSet {
  const minItem = opts.minItemInteractions ?? 5;
  const minUser = opts.minUserInteractions ?? 5;
  const minAppItem = opts.minAppItemInteractions ?? 2;
  const testFraction = opts.testFraction ?? 0.1;
  const rand = mulberry32(opts.seed ?? 42);

  const countByMovie = new Map<number, number>();
  const appUsersByMovie = new Map<number, Set<string>>();
  for (const it of interactions) {
    countByMovie.set(it.movieId, (countByMovie.get(it.movieId) ?? 0) + 1);
    if (!it.userKey.startsWith('app:')) continue;
    let users = appUsersByMovie.get(it.movieId);
    if (!users) appUsersByMovie.set(it.movieId, (users = new Set()));
    users.add(it.userKey);
  }

  const movieIds = [0];
  const indexOfMovie = new Map<number, number>();
  for (const [movieId, count] of countByMovie) {
    if (count < minItem && (appUsersByMovie.get(movieId)?.size ?? 0) < minAppItem) continue;
    indexOfMovie.set(movieId, movieIds.length);
    movieIds.push(movieId);
  }

  const byUser = new Map<string, Interaction[]>();
  for (const it of interactions) {
    if (!indexOfMovie.has(it.movieId)) continue;
    let list = byUser.get(it.userKey);
    if (!list) byUser.set(it.userKey, (list = []));
    list.push(it);
  }

  const userKeys: string[] = [];
  const histories: Int32Array[] = [];
  const test: { user: number; target: number }[] = [];
  const itemCounts = new Int32Array(movieIds.length);

  for (const [userKey, list] of byUser) {
    // O casal pode ter só a busca da tela "assistir juntos", e amigos um filme aceito.
    const min = userKey.startsWith('couple:') || userKey.startsWith('friends:') ? 1 : minUser;
    if (list.length < min) continue;
    list.sort((a, b) => a.ts - b.ts);
    const seq = dedupe(list.map((it) => indexOfMovie.get(it.movieId)!));
    if (seq.length < min) continue;

    const user = userKeys.length;
    userKeys.push(userKey);

    // App, casal e amigos ficam sempre no treino: a avaliação é do MovieLens.
    const isTest =
      !userKey.startsWith('app:') &&
      !userKey.startsWith('couple:') &&
      !userKey.startsWith('friends:') &&
      rand() < testFraction;
    if (isTest) test.push({ user, target: seq.pop()! });

    histories.push(Int32Array.from(seq));
    for (const i of seq) itemCounts[i]!++;
  }

  return { movieIds, indexOfMovie, userKeys, histories, test, itemCounts };
}

function dedupe(seq: number[]): number[] {
  const seen = new Set<number>();
  return seq.filter((i) => (seen.has(i) ? false : (seen.add(i), true)));
}

/** Gerador pseudoaleatório com semente: treinos reproduzíveis. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
