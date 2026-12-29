import * as tf from '@tensorflow/tfjs';
import { GENRE_DIM, ITEM_FEATURE_DIM } from '../features';
import type { UserTowerWeights } from '../user-tower';

/**
 * Rede Two-Tower ("duas torres") escrita com a API de baixo nível do TF.js
 * (tf.variable + optimizer), pra ficar explícito cada passo do cálculo.
 *
 *  TORRE DO FILME                         TORRE DO USUÁRIO
 *  embedding do id (aprendido)            média dos vetores dos filmes que curtiu
 *  + features de conteúdo (gêneros...)    + média dos gêneros desses filmes
 *        Dense(relu) -> Dense                   Dense(relu) -> Dense
 *        normaliza (L2)                         normaliza (L2)
 *               \_____ produto escalar = afinidade _____/
 *
 * Perda: softmax com "negativos do próprio lote" (in-batch negatives). Num lote de B
 * usuários, o filme-alvo de cada um é o positivo e os alvos dos outros B-1 usuários
 * servem de negativos. É o padrão em sistemas de recomendação de grande porte.
 */

export interface TwoTowerConfig {
  embeddingDim: number;
  idDim: number;
  hidden: number;
  /** Quanto menor, mais "afiado" o softmax. */
  temperature: number;
  learningRate: number;
  /** Máximo de filmes do histórico usados pra montar o vetor do usuário. */
  historySize: number;
  /** Probabilidade de esconder o id do filme-alvo: força a torre a aprender com o conteúdo (ajuda no cold start). */
  idDropout: number;
}

export const DEFAULT_CONFIG: TwoTowerConfig = {
  embeddingDim: 64,
  idDim: 32,
  hidden: 128,
  temperature: 0.05,
  learningRate: 0.003,
  historySize: 30,
  idDropout: 0.1,
};

export class TwoTowerModel {
  readonly config: TwoTowerConfig;
  readonly numItems: number;
  /** Features de conteúdo por índice de item (linha 0 = OOV, zeros). Constante. */
  readonly itemFeatures: tf.Tensor2D;

  private readonly itemIdEmb: tf.Variable;
  private readonly iW1: tf.Variable;
  private readonly ib1: tf.Variable;
  private readonly iW2: tf.Variable;
  private readonly ib2: tf.Variable;
  private readonly uW1: tf.Variable;
  private readonly ub1: tf.Variable;
  private readonly uW2: tf.Variable;
  private readonly ub2: tf.Variable;

  constructor(itemFeatures: number[][], config: Partial<TwoTowerConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    const { embeddingDim: D, idDim, hidden } = this.config;
    this.numItems = itemFeatures.length;
    if (itemFeatures.some((f) => f.length !== ITEM_FEATURE_DIM)) throw new Error('Features com dimensão errada');
    this.itemFeatures = tf.tensor2d(itemFeatures, [this.numItems, ITEM_FEATURE_DIM]);

    this.itemIdEmb = makeVariable(() => tf.randomNormal([this.numItems, idDim], 0, 0.05), 'item_id_emb');
    this.iW1 = glorot([idDim + ITEM_FEATURE_DIM, hidden], 'item_w1');
    this.ib1 = makeVariable(() => tf.zeros([hidden]), 'item_b1');
    this.iW2 = glorot([hidden, D], 'item_w2');
    this.ib2 = makeVariable(() => tf.zeros([D]), 'item_b2');
    this.uW1 = glorot([D + GENRE_DIM, hidden], 'user_w1');
    this.ub1 = makeVariable(() => tf.zeros([hidden]), 'user_b1');
    this.uW2 = glorot([hidden, D], 'user_w2');
    this.ub2 = makeVariable(() => tf.zeros([D]), 'user_b2');
  }

  get variables(): tf.Variable[] {
    return [this.itemIdEmb, this.iW1, this.ib1, this.iW2, this.ib2, this.uW1, this.ub1, this.uW2, this.ub2];
  }

  /** Torre do filme a partir do id (pode ser 0 = desconhecido) e das features. */
  itemTower(idIdx: tf.Tensor1D, feats: tf.Tensor2D): tf.Tensor2D {
    return tf.tidy(() => {
      const idEmb = embeddingLookup(this.itemIdEmb as tf.Tensor2D, idIdx);
      const x = tf.concat([idEmb, feats], 1);
      const h = tf.relu(tf.add(tf.matMul(x, this.iW1), this.ib1));
      return l2Normalize(tf.add(tf.matMul(h, this.iW2), this.ib2) as tf.Tensor2D);
    });
  }

  /** Torre do filme para itens do vocabulário (id e features vêm do mesmo índice). */
  itemTowerByIndex(idx: tf.Tensor1D): tf.Tensor2D {
    return tf.tidy(() => this.itemTower(idx, tf.gather(this.itemFeatures, idx) as tf.Tensor2D));
  }

  /**
   * Torre do usuário.
   * @param histVecs [B, H, D] vetores (saída da torre do filme) do histórico
   * @param histGenres [B, H, G] multi-hot de gêneros do histórico
   * @param mask [B, H] 1 = posição válida, 0 = preenchimento
   */
  userTower(histVecs: tf.Tensor3D, histGenres: tf.Tensor3D, mask: tf.Tensor2D): tf.Tensor2D {
    return tf.tidy(() => {
      const m = mask.expandDims(2);
      const count = tf.maximum(mask.sum(1, true), 1);
      const meanVec = tf.div(histVecs.mul(m).sum(1), count);
      const meanGenre = tf.div(histGenres.mul(m).sum(1), count);
      const x = tf.concat([meanVec, meanGenre], 1);
      const h = tf.relu(tf.add(tf.matMul(x, this.uW1), this.ub1));
      return l2Normalize(tf.add(tf.matMul(h, this.uW2), this.ub2) as tf.Tensor2D);
    });
  }

  /** Vetores de usuário a partir de listas de índices de itens (históricos). */
  userTowerFromHistories(histories: readonly (readonly number[])[]): tf.Tensor2D {
    const H = this.config.historySize;
    const B = histories.length;
    const idx = new Int32Array(B * H);
    const mask = new Float32Array(B * H);
    histories.forEach((hist, b) => {
      const recent = hist.slice(-H);
      recent.forEach((item, j) => {
        idx[b * H + j] = item;
        mask[b * H + j] = 1;
      });
    });
    return tf.tidy(() => {
      const flat = tf.tensor1d(idx, 'int32');
      const vecs = this.itemTowerByIndex(flat).reshape([B, H, this.config.embeddingDim]) as tf.Tensor3D;
      const genres = tf
        .gather(this.itemFeatures, flat)
        .slice([0, 0], [B * H, GENRE_DIM])
        .reshape([B, H, GENRE_DIM]) as tf.Tensor3D;
      return this.userTower(vecs, genres, tf.tensor2d(mask, [B, H]));
    });
  }

  /** Vetores de todos os itens do vocabulário: [numItems, D] (linha 0 = OOV). */
  allItemVectors(batchSize = 4096): tf.Tensor2D {
    const parts: tf.Tensor2D[] = [];
    for (let start = 0; start < this.numItems; start += batchSize) {
      const end = Math.min(this.numItems, start + batchSize);
      parts.push(tf.tidy(() => this.itemTowerByIndex(tf.range(start, end, 1, 'int32') as tf.Tensor1D)));
    }
    const all = tf.concat(parts, 0);
    parts.forEach((p) => p.dispose());
    return all;
  }

  /** Pesos da torre do usuário em JSON, pro `userVector()` em JS puro. */
  exportUserTower(): UserTowerWeights {
    return {
      embeddingDim: this.config.embeddingDim,
      genreDim: GENRE_DIM,
      layers: [
        { w: this.uW1.arraySync() as number[][], b: this.ub1.arraySync() as number[] },
        { w: this.uW2.arraySync() as number[][], b: this.ub2.arraySync() as number[] },
      ],
    };
  }

  dispose() {
    this.itemFeatures.dispose();
    this.variables.forEach((v) => v.dispose());
  }
}

/**
 * `tf.gather` com gradiente rápido.
 *
 * No backend CPU (JS puro) o gradiente padrão do gather usa `unsortedSegmentSum`,
 * que é absurdamente lento: medimos ~150 s por passo com 7.680 consultas numa tabela
 * de 2 mil filmes. Aqui o gradiente é um "scatter-add" direto em Float32Array:
 * pra cada linha consultada, soma o gradiente que chegou na linha da tabela. O(M·D).
 * O resultado é idêntico (há teste comparando com o tf.gather original).
 */
export const embeddingLookup = tf.customGrad(((table: tf.Tensor2D, ids: tf.Tensor1D) => {
  const value = tf.gather(table, ids);
  const gradFunc = (dy: tf.Tensor) => {
    const [rows, dim] = table.shape;
    const grad = new Float32Array(rows * dim);
    const dyData = dy.dataSync();
    const idData = ids.dataSync();
    for (let i = 0; i < idData.length; i++) {
      const base = idData[i]! * dim;
      const src = i * dim;
      for (let j = 0; j < dim; j++) grad[base + j]! += dyData[src + j]!;
    }
    return [tf.tensor2d(grad, [rows, dim]), tf.zerosLike(ids)];
  };
  return { value, gradFunc };
}) as unknown as Parameters<typeof tf.customGrad>[0]) as unknown as (table: tf.Tensor2D, ids: tf.Tensor1D) => tf.Tensor2D;

/** Cria a variável dentro de um tidy pra não vazar o tensor usado como valor inicial. */
function makeVariable(init: () => tf.Tensor, name: string): tf.Variable {
  return tf.tidy(() => tf.variable(init(), true, name));
}

function glorot(shape: [number, number], name: string): tf.Variable {
  const std = Math.sqrt(2 / (shape[0] + shape[1]));
  return makeVariable(() => tf.randomNormal(shape, 0, std), name);
}

function l2Normalize(x: tf.Tensor2D): tf.Tensor2D {
  return tf.tidy(() => tf.div(x, tf.sqrt(tf.add(tf.sum(tf.square(x), 1, true), 1e-12))) as tf.Tensor2D);
}
