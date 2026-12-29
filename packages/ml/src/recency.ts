/**
 * Bônus de novidade somado à similaridade na hora de ordenar recomendações.
 *
 * As similaridades do modelo ficam num intervalo estreito (ex.: 0.95–0.98), então
 * um bônus de até 0.04 basta pra um lançamento passar na frente de um clássico
 * parecido, sem trazer lançamento que não tem nada a ver com o gosto da pessoa.
 *
 * Meia-vida de 2 anos: este ano +0.04, 2 anos +0.02, 4 anos +0.01, 10 anos ~0.
 * Filme ainda não lançado ganha o bônus cheio. Sem ano, sem bônus.
 */
export const RECENCY_MAX_BOOST = 0.04;
export const RECENCY_HALF_LIFE_YEARS = 2;

export function recencyBoost(releaseYear: number | null | undefined, currentYear = new Date().getFullYear()): number {
  if (releaseYear == null) return 0;
  const age = Math.max(0, currentYear - releaseYear);
  return RECENCY_MAX_BOOST * 2 ** (-age / RECENCY_HALF_LIFE_YEARS);
}

/**
 * Bônus de clássico: filme com CLASSIC_MIN_AGE anos ou mais e nota externa (IMDb, ou TMDB)
 * a partir de CLASSIC_MIN_SCORE. Cresce com a nota até o mesmo teto do bônus de novidade:
 * 7.5 -> 0, 8.0 -> +0.02, 8.5 ou mais -> +0.04.
 * Junto com o de novidade, valoriza os dois extremos: lançamentos e clássicos aclamados.
 */
export const CLASSIC_MIN_AGE = 25;
export const CLASSIC_MIN_SCORE = 7.5;
export const CLASSIC_FULL_SCORE = 8.5;
export const CLASSIC_MAX_BOOST = RECENCY_MAX_BOOST;

/** Um protagonista em comum com o que a pessoa já curtiu. Dois ou mais batem no teto. */
export const ACTOR_BOOST_PER_LEAD = 0.03;
export const ACTOR_BOOST_MAX = 0.06;

export function actorBoost(candidateActorIds: readonly number[], favoriteActorIds: ReadonlySet<number>): number {
  let shared = 0;
  for (const id of candidateActorIds) if (favoriteActorIds.has(id)) shared++;
  return Math.min(ACTOR_BOOST_MAX, shared * ACTOR_BOOST_PER_LEAD);
}

export function classicBoost(
  releaseYear: number | null | undefined,
  externalScore: number | null | undefined,
  currentYear = new Date().getFullYear(),
): number {
  if (releaseYear == null || externalScore == null) return 0;
  if (currentYear - releaseYear < CLASSIC_MIN_AGE || externalScore < CLASSIC_MIN_SCORE) return 0;
  const t = Math.min(1, (externalScore - CLASSIC_MIN_SCORE) / (CLASSIC_FULL_SCORE - CLASSIC_MIN_SCORE));
  return CLASSIC_MAX_BOOST * t;
}

/** Reordena candidatos por similaridade + novidade. O `score` devolvido já inclui o bônus. */
export function rankWithRecency<T extends { movie: { id: number; releaseYear: number | null }; score: number }>(
  rows: readonly T[],
  currentYear?: number,
): T[] {
  return rankWithBoosts(rows, new Map(), currentYear);
}

/**
 * Reordena por similaridade + novidade + clássico. `externalScores` é a nota 0–10 por id do filme.
 * O `score` devolvido já inclui os bônus.
 */
export function rankWithBoosts<T extends { movie: { id: number; releaseYear: number | null }; score: number }>(
  rows: readonly T[],
  externalScores: ReadonlyMap<number, number>,
  currentYear?: number,
): T[] {
  return rows
    .map((row) => ({
      ...row,
      score:
        row.score +
        recencyBoost(row.movie.releaseYear, currentYear) +
        classicBoost(row.movie.releaseYear, externalScores.get(row.movie.id), currentYear),
    }))
    .sort((a, b) => b.score - a.score);
}
