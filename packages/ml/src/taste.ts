import { l2Normalize } from './user-tower';

/** Chave estável do par no treino. A ordem dos dois ids não muda a chave. */
export function coupleUserKey(a: string, b: string): string {
  return a < b ? `couple:${a}:${b}` : `couple:${b}:${a}`;
}

/** Chave estável do par de amigos no treino. A ordem dos dois ids não muda a chave. */
export function friendsUserKey(a: string, b: string): string {
  return a < b ? `friends:${a}:${b}` : `friends:${b}:${a}`;
}

/** Ponto médio no espaço dos embeddings: o gosto intermediário dos dois. */
export function blendVectors(a: readonly number[], b: readonly number[]): number[] {
  if (a.length !== b.length) throw new Error('Vetores de tamanhos diferentes');
  return l2Normalize(a.map((v, i) => (v + b[i]!) / 2));
}

/**
 * O multi-hot declarado entra como mais uma linha na média de gêneros.
 * Sem histórico, a média é só o que a pessoa disse que gosta.
 */
export function withDeclaredGenres(
  historyGenres: readonly (readonly number[])[],
  declared: readonly number[],
): number[][] {
  const rows = historyGenres.map((row) => [...row]);
  if (!declared.some((v) => v > 0)) return rows;
  return [...rows, [...declared]];
}

/**
 * Quanto um filme fica no meio do gosto de dois lados.
 * 1 acerta os dois, 0.5 acerta só um, 0 não acerta nenhum.
 * Um lado sem gêneros não puxa a conta.
 */
export function genreBridgeScore(
  movieGenres: readonly string[],
  sideA: readonly string[],
  sideB: readonly string[],
): number {
  const movie = new Set(movieGenres);
  const cover = (side: readonly string[]) => {
    if (!side.length) return 1;
    let hit = 0;
    for (const genre of side) if (movie.has(genre)) hit++;
    return hit / side.length;
  };
  if (!sideA.length && !sideB.length) return 1;
  if (!sideA.length) return cover(sideB);
  if (!sideB.length) return cover(sideA);
  return (cover(sideA) + cover(sideB)) / 2;
}
