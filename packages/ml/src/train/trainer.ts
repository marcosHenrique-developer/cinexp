import * as tf from '@tensorflow/tfjs';
import { GENRE_DIM } from '../features';
import { mulberry32, type TrainingSet } from '../dataset';
import { rankingMetrics, rankOf, type RankingMetrics } from '../metrics';
import { TwoTowerModel, type TwoTowerConfig } from './two-tower';

export interface TrainOptions {
  epochs: number;
  batchSize: number;
  seed: number;
  /**
   * Limite de exemplos por época. Uma época = um exemplo por "curtida" do treino
   * (no ml-latest-small são ~48 mil); com o ml-32m vale limitar.
   */
  maxExamplesPerEpoch?: number;
  config?: Partial<TwoTowerConfig>;
  onEpochEnd?: (info: { epoch: number; loss: number; seconds: number; steps: number }) => void | Promise<void>;
}

export const DEFAULT_TRAIN_OPTIONS: TrainOptions = { epochs: 10, batchSize: 256, seed: 42 };

/** Negativos do mesmo gênero. O lote inteiro puxava a rede para o filme famoso. */
export const SIMILAR_NEGATIVES = 32;

/**
 * Treina a Two-Tower.
 * @param itemFeatures features de conteúdo por índice de item (mesma ordem de `data.movieIds`)
 */
export async function trainTwoTower(
  data: TrainingSet,
  itemFeatures: number[][],
  options: Partial<TrainOptions> = {},
): Promise<{ model: TwoTowerModel; lossHistory: number[] }> {
  const opts = { ...DEFAULT_TRAIN_OPTIONS, ...options };
  const model = new TwoTowerModel(itemFeatures, opts.config);
  const { historySize: H, idDropout, temperature } = model.config;
  const rand = mulberry32(opts.seed);
  const buckets = genreBuckets(itemFeatures);
  const logFreq = Array.from(data.itemCounts, (count) => Math.log(count + 1));
  const optimizer = tf.train.adam(model.config.learningRate);

  // Um exemplo por curtida: (usuário, posição do filme-alvo no histórico dele).
  // Só usuários com 2+ filmes: 1 vira alvo, o resto é o histórico.
  const exUser: number[] = [];
  const exPos: number[] = [];
  data.histories.forEach((h, u) => {
    if (h.length < 2) return;
    for (let p = 0; p < h.length; p++) {
      exUser.push(u);
      exPos.push(p);
    }
  });
  if (new Set(exUser).size < 2) throw new Error('Dados insuficientes pra treinar (precisa de 2+ usuários com 2+ filmes).');
  const order = Array.from(exUser.keys());
  const B = Math.min(opts.batchSize, order.length);
  const perEpoch = Math.min(order.length, opts.maxExamplesPerEpoch ?? Infinity);
  const lossHistory: number[] = [];

  for (let epoch = 1; epoch <= opts.epochs; epoch++) {
    const started = performance.now();
    shuffle(order, rand);
    let lossSum = 0;
    let steps = 0;

    for (let start = 0; start + B <= perEpoch; start += B) {
      const ex = order.slice(start, start + B);
      const batch = sampleBatch(
        data.histories,
        ex.map((i) => exUser[i]!),
        ex.map((i) => exPos[i]!),
        H,
        idDropout,
        buckets,
        itemFeatures,
        rand,
      );

      const loss = tf.tidy(() => {
        const targetIds = tf.tensor1d(batch.targetIds, 'int32');
        const targetIdx = tf.tensor1d(batch.targetIdx, 'int32');
        const histIdx = tf.tensor1d(batch.histIdx, 'int32');
        const negIdx = tf.tensor1d(batch.negatives, 'int32');
        const mask = tf.tensor2d(batch.mask, [B, H]);
        const negMask = tf.tensor2d(batch.negativeMask, [B, SIMILAR_NEGATIVES]);
        const labels = tf.oneHot(tf.zeros([B], 'int32'), SIMILAR_NEGATIVES + 1);
        const posLogQ = tf.tensor1d(Array.from(batch.targetIdx, (id) => logFreq[id] ?? 0));
        const negLogQ = tf.tensor2d(
          Array.from(batch.negatives, (id) => logFreq[id] ?? 0),
          [B, SIMILAR_NEGATIVES],
        );

        return optimizer.minimize(
          () => {
            const D = model.config.embeddingDim;
            const targets = model.itemTower(targetIds, tf.gather(model.itemFeatures, targetIdx) as tf.Tensor2D);
            const negatives = model.itemTowerByIndex(negIdx).reshape([B, SIMILAR_NEGATIVES, D]) as tf.Tensor3D;
            const histVecs = model.itemTowerByIndex(histIdx).reshape([B, H, D]) as tf.Tensor3D;
            const histGenres = tf
              .gather(model.itemFeatures, histIdx)
              .slice([0, 0], [B * H, GENRE_DIM])
              .reshape([B, H, GENRE_DIM]) as tf.Tensor3D;
            const users = model.userTower(histVecs, histGenres, mask);
            // Acerto entre filmes do mesmo clima. log(frequência) tira o prêmio de ser famoso.
            const positive = tf.sub(tf.div(tf.sum(tf.mul(users, targets), 1), temperature), posLogQ).expandDims(1);
            const negative = tf.sub(tf.div(tf.sum(tf.mul(negatives, users.expandDims(1)), 2), temperature), negLogQ);
            const logits = tf.concat([positive, tf.add(negative, negMask)], 1);
            return tf.losses.softmaxCrossEntropy(labels, logits) as tf.Scalar;
          },
          true,
          model.variables,
        )!;
      });

      lossSum += (await loss.data())[0]!;
      loss.dispose();
      steps++;
    }

    const epochLoss = lossSum / Math.max(steps, 1);
    lossHistory.push(epochLoss);
    await opts.onEpochEnd?.({ epoch, loss: epochLoss, seconds: (performance.now() - started) / 1000, steps });
  }

  optimizer.dispose();
  return { model, lossHistory };
}

/**
 * Monta um lote. O histórico é o que a pessoa já curtiu.
 * Os negativos são outros filmes do mesmo gênero, não o restante do lote:
 * filme famoso entrava em todo lote e a rede aprendia a popularidade.
 */
function sampleBatch(
  histories: readonly Int32Array[],
  users: readonly number[],
  positions: readonly number[],
  H: number,
  idDropout: number,
  buckets: readonly (readonly number[])[],
  features: readonly (readonly number[])[],
  rand: () => number,
) {
  const B = users.length;
  const targetIds = new Int32Array(B);
  const targetIdx = new Int32Array(B);
  const histIdx = new Int32Array(B * H);
  const mask = new Float32Array(B * H);
  const negatives = new Int32Array(B * SIMILAR_NEGATIVES);
  const negativeMask = new Float32Array(B * SIMILAR_NEGATIVES);

  users.forEach((u, b) => {
    const seen = new Set(histories[u]!);
    const sequence = Array.from(histories[u]!);
    const target = sequence[positions[b]!]!;
    sequence.splice(positions[b]!, 1);
    shuffle(sequence, rand);
    targetIdx[b] = target;
    targetIds[b] = rand() < idDropout ? 0 : target;
    sequence.slice(0, H).forEach((item, j) => {
      histIdx[b * H + j] = item;
      mask[b * H + j] = 1;
    });
    const picked = pickSimilarNegatives(target, seen, buckets, genreIndexes(features[target] ?? []), SIMILAR_NEGATIVES, rand);
    picked.forEach((item, j) => {
      negatives[b * SIMILAR_NEGATIVES + j] = item;
    });
    for (let j = picked.length; j < SIMILAR_NEGATIVES; j++) negativeMask[b * SIMILAR_NEGATIVES + j] = -1e9;
  });

  return { targetIds, targetIdx, histIdx, mask, negatives, negativeMask };
}

/** Filmes de cada gênero. O índice 0 (filme desconhecido) fica de fora. */
export function genreBuckets(features: readonly (readonly number[])[]): number[][] {
  const buckets = Array.from({ length: GENRE_DIM }, () => [] as number[]);
  for (let item = 1; item < features.length; item++) {
    for (const genre of genreIndexes(features[item] ?? [])) buckets[genre]!.push(item);
  }
  return buckets;
}

/**
 * Sorteia filmes do mesmo gênero, sem repetir o que a pessoa já curtiu.
 * Sem gênero em comum, sorteia qualquer outro filme, ainda sem pesar pela fama.
 */
export function pickSimilarNegatives(
  target: number,
  forbidden: ReadonlySet<number>,
  buckets: readonly (readonly number[])[],
  targetGenres: readonly number[],
  count: number,
  rand: () => number,
): number[] {
  const pools = targetGenres.map((genre) => buckets[genre] ?? []).filter((pool) => pool.length > 1);
  const fallback = buckets.flat();
  const source = pools.length ? pools : fallback.length ? [fallback] : [];
  const picked: number[] = [];
  const used = new Set(forbidden);
  let guard = 0;
  while (picked.length < count && source.length && guard < count * 30) {
    guard++;
    const pool = source[Math.floor(rand() * source.length)]!;
    const item = pool[Math.floor(rand() * pool.length)]!;
    if (item === target || used.has(item)) continue;
    used.add(item);
    picked.push(item);
  }
  return picked;
}

function genreIndexes(features: readonly number[]): number[] {
  const genres: number[] = [];
  for (let genre = 0; genre < GENRE_DIM; genre++) if ((features[genre] ?? 0) > 0) genres.push(genre);
  return genres;
}

export interface EvaluationSlice {
  model: RankingMetrics;
  popularityBaseline: RankingMetrics;
}

export interface EvaluationResult {
  /** Filme escondido no catálogo inteiro. A lista de populares já acerta boa parte. */
  catalog: EvaluationSlice;
  /** Filme escondido só entre os do mesmo gênero. É o número que decide a publicação. */
  similar: EvaluationSlice;
}

/**
 * Avaliação leave-last-out. O modelo vê o histórico e precisa achar o filme
 * escondido. `similar` restringe a disputa aos filmes do mesmo clima.
 */
export function evaluate(model: TwoTowerModel, data: TrainingSet, k = 10, maxUsers = 2000): EvaluationResult {
  const cases = data.test.slice(0, maxUsers);
  const features = model.itemFeatures.arraySync() as number[][];
  const buckets = genreBuckets(features);
  const catalogModel: number[] = [];
  const catalogPop: number[] = [];
  const similarModel: number[] = [];
  const similarPop: number[] = [];
  const itemVectors = model.allItemVectors();

  const chunk = 256;
  for (let start = 0; start < cases.length; start += chunk) {
    const slice = cases.slice(start, start + chunk);
    const histories = slice.map((c) => Array.from(data.histories[c.user]!));
    const scores = tf.tidy(() => tf.matMul(model.userTowerFromHistories(histories), itemVectors, false, true));
    const flat = scores.dataSync();
    scores.dispose();
    slice.forEach((c, i) => {
      const row = flat.subarray(i * model.numItems, (i + 1) * model.numItems);
      const seen = new Set([0, ...histories[i]!]);
      catalogModel.push(rankOf(row, c.target, seen));
      catalogPop.push(rankOf(data.itemCounts, c.target, seen));
      const outside = outsideGenre(c.target, features, buckets, seen);
      similarModel.push(rankOf(row, c.target, outside));
      similarPop.push(rankOf(data.itemCounts, c.target, outside));
    });
  }

  itemVectors.dispose();
  return {
    catalog: { model: rankingMetrics(catalogModel, k), popularityBaseline: rankingMetrics(catalogPop, k) },
    similar: { model: rankingMetrics(similarModel, k), popularityBaseline: rankingMetrics(similarPop, k) },
  };
}

/** Itens que não dividem gênero com o alvo, mais o que a pessoa já viu. */
function outsideGenre(
  target: number,
  features: readonly (readonly number[])[],
  buckets: readonly (readonly number[])[],
  seen: ReadonlySet<number>,
): Set<number> {
  const genres = genreIndexes(features[target] ?? []);
  const pool = new Set<number>([target]);
  for (const genre of genres) for (const item of buckets[genre] ?? []) pool.add(item);
  if (pool.size <= 1) return new Set(seen);
  const outside = new Set(seen);
  for (let item = 0; item < features.length; item++) if (!pool.has(item)) outside.add(item);
  return outside;
}

function shuffle<T>(xs: T[], rand: () => number) {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [xs[i], xs[j]] = [xs[j]!, xs[i]!];
  }
}
