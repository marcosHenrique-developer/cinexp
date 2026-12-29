/**
 * Métricas de avaliação de recomendação (protocolo "leave-last-out"):
 * pra cada usuário de teste escondemos o último filme que ele curtiu e
 * vemos em que posição o modelo o coloca no ranking.
 */

export interface RankingMetrics {
  users: number;
  /** % de usuários em que o filme escondido apareceu no top K. */
  hitRateAtK: number;
  /** Ganho cumulativo descontado: acertar em 1º vale mais que em 10º. */
  ndcgAtK: number;
  k: number;
}

/** `ranks`: posição (0 = primeiro) do item escondido pra cada usuário. */
export function rankingMetrics(ranks: readonly number[], k: number): RankingMetrics {
  let hits = 0;
  let ndcg = 0;
  for (const r of ranks) {
    if (r < k) {
      hits++;
      ndcg += 1 / Math.log2(r + 2);
    }
  }
  const n = ranks.length || 1;
  return { users: ranks.length, hitRateAtK: hits / n, ndcgAtK: ndcg / n, k };
}

/**
 * Posição do `target` quando os itens são ordenados por score decrescente,
 * ignorando os itens que o usuário já viu (`exclude`).
 */
export function rankOf(scores: ArrayLike<number>, target: number, exclude: ReadonlySet<number>): number {
  const t = scores[target]!;
  let rank = 0;
  for (let i = 0; i < scores.length; i++) {
    if (i === target || exclude.has(i)) continue;
    if (scores[i]! > t) rank++;
  }
  return rank;
}
