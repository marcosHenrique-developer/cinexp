import { GENRE_DIM } from './features';

/**
 * Torre do usuário em JavaScript puro (sem TF.js).
 *
 * O treino roda no worker com TF.js; depois os pesos desta torre (poucos KB) são
 * salvos no banco. A API usa esta função pra calcular, na hora, o vetor de um
 * usuário que acabou de favoritar algo — sem esperar o próximo treino.
 *
 * Entrada: vetores (já calculados pela torre do filme) dos filmes que o usuário
 * curtiu + os gêneros desses filmes. Saída: vetor normalizado no mesmo espaço
 * dos filmes, então "produto escalar alto" = "ele deve curtir".
 *
 * A matemática aqui TEM que bater com `TwoTowerModel.userTower` (há teste pra isso).
 */

export interface DenseLayer {
  /** Matriz [entrada][saída] */
  w: number[][];
  b: number[];
}

export interface UserTowerWeights {
  embeddingDim: number;
  genreDim: number;
  layers: DenseLayer[]; // ReLU em todas menos a última
}

export function userVector(
  weights: UserTowerWeights,
  historyVectors: readonly (readonly number[])[],
  historyGenres: readonly (readonly number[])[],
): number[] {
  if (weights.genreDim !== GENRE_DIM) throw new Error('Pesos de outra versão de features (genreDim diferente)');
  const input = [
    ...mean(historyVectors, weights.embeddingDim),
    ...mean(historyGenres, weights.genreDim),
  ];
  let x = input;
  weights.layers.forEach((layer, i) => {
    x = dense(x, layer);
    if (i < weights.layers.length - 1) x = x.map((v) => Math.max(0, v));
  });
  return l2Normalize(x);
}

function dense(x: number[], { w, b }: DenseLayer): number[] {
  const out = b.slice();
  for (let i = 0; i < x.length; i++) {
    const xi = x[i]!;
    if (xi === 0) continue;
    const row = w[i]!;
    for (let j = 0; j < out.length; j++) out[j]! += xi * row[j]!;
  }
  return out;
}

function mean(rows: readonly (readonly number[])[], dim: number): number[] {
  const out = new Array<number>(dim).fill(0);
  if (!rows.length) return out;
  for (const r of rows) for (let j = 0; j < dim; j++) out[j]! += r[j] ?? 0;
  return out.map((v) => v / rows.length);
}

export function l2Normalize(x: number[]): number[] {
  const norm = Math.sqrt(x.reduce((s, v) => s + v * v, 0)) || 1;
  return x.map((v) => v / norm);
}
