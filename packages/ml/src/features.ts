import { GENRES, isGenre } from './genres';

/**
 * Features de conteúdo de um filme: o que a torre do filme "sabe" além do id.
 * É isso que permite gerar vetor pra filme novo, que ninguém avaliou ainda.
 *
 *   [ gêneros (19) | ano | tem ano | nota /10 | tem nota | protagonistas (16 baldes) ]
 *
 * Os protagonistas não cabem num multi-hot. Os ids do TMDB dos 5 primeiros do
 * elenco caem em baldes fixos, então dois filmes com o mesmo ator compartilham
 * um 1 no mesmo lugar e o treino aprende esse gosto.
 */
export const GENRE_DIM = GENRES.length;
export const ACTOR_FEATURE_DIM = 16;
export const ITEM_FEATURE_DIM = GENRE_DIM + 4 + ACTOR_FEATURE_DIM;

export interface ItemContent {
  genres: readonly string[];
  releaseYear?: number | null;
  /** Nota externa 0–10 (IMDb, se houver; senão TMDB). */
  externalScore?: number | null;
  /** Ids do TMDB dos protagonistas, na ordem do crédito. */
  actorIds?: readonly number[];
}

export function genreMultiHot(genres: readonly string[]): number[] {
  const v = new Array<number>(GENRE_DIM).fill(0);
  for (const g of genres) {
    if (!isGenre(g)) continue;
    v[GENRES.indexOf(g)] = 1;
  }
  return v;
}

export function itemFeatures(item: ItemContent): number[] {
  const year = item.releaseYear ?? null;
  const score = item.externalScore ?? null;
  return [
    ...genreMultiHot(item.genres),
    year === null ? 0 : clamp((year - 1900) / 130, 0, 1),
    year === null ? 0 : 1,
    score === null ? 0 : clamp(score / 10, 0, 1),
    score === null ? 0 : 1,
    ...actorFeatures(item.actorIds ?? []),
  ];
}

/** Até 5 protagonistas. Cada um acende um balde; o mesmo id acende sempre o mesmo. */
export function actorFeatures(actorIds: readonly number[]): number[] {
  const v = new Array<number>(ACTOR_FEATURE_DIM).fill(0);
  for (const id of actorIds.slice(0, 5)) {
    if (!Number.isInteger(id) || id <= 0) continue;
    v[mix(id) % ACTOR_FEATURE_DIM] = 1;
  }
  return v;
}

function mix(id: number) {
  let x = id >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}

function clamp(x: number, min: number, max: number) {
  return Math.min(max, Math.max(min, x));
}
