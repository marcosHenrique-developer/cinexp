import { beforeAll, describe, expect, it } from 'vitest';
import * as tf from '@tensorflow/tfjs';
import {
  GENRE_DIM,
  blendVectors,
  buildTrainingSet,
  coupleUserKey,
  friendsUserKey,
  genreBridgeScore,
  genresFromMovieLens,
  genresFromTmdbIds,
  itemFeatures,
  mulberry32,
  rankOf,
  classicBoost,
  ACTOR_FEATURE_DIM,
  actorBoost,
  rankWithBoosts,
  rankWithRecency,
  rankingMetrics,
  recencyBoost,
  userVector,
  withDeclaredGenres,
  type Interaction,
} from '../src';
import { TwoTowerModel, embeddingLookup, evaluate, genreBuckets, pickSimilarNegatives, trainTwoTower, useBackend } from '../src/train';

beforeAll(async () => {
  await useBackend('wasm');
});

describe('gêneros', () => {
  it('converte MovieLens e TMDB pras mesmas chaves', () => {
    expect(genresFromMovieLens('Adventure|Children|Fantasy|IMAX')).toEqual(['adventure', 'family', 'fantasy']);
    expect(genresFromMovieLens('Film-Noir|Crime')).toEqual(['crime', 'mystery']);
    expect(genresFromTmdbIds([28, 878, 999999])).toEqual(['action', 'science_fiction']);
  });
});

describe('features', () => {
  it('gera vetor de tamanho fixo e marca ausência de ano/nota', () => {
    const f = itemFeatures({ genres: ['drama'], releaseYear: null, externalScore: 8.5 });
    expect(f).toHaveLength(GENRE_DIM + 4 + ACTOR_FEATURE_DIM);
    expect(f.slice(GENRE_DIM, GENRE_DIM + 4)).toEqual([0, 0, 0.85, 1]);
    expect(f.slice(GENRE_DIM + 4)).toEqual(new Array(ACTOR_FEATURE_DIM).fill(0));
  });

  it('o mesmo protagonista acende o mesmo balde nos dois filmes', () => {
    const tail = (ids: number[]) => itemFeatures({ genres: [], actorIds: ids }).slice(GENRE_DIM + 4);
    expect(tail([31])).toEqual(tail([31]));
    expect(tail([31]).reduce((sum, value) => sum + value, 0)).toBe(1);
    const both = tail([31, 500]);
    expect(both.reduce((sum, value) => sum + value, 0)).toBeGreaterThanOrEqual(1);
    expect(actorBoost([31, 500], new Set([31]))).toBeCloseTo(0.03);
    expect(actorBoost([31, 500], new Set([31, 500]))).toBeCloseTo(0.06);
  });
});

describe('métricas', () => {
  it('calcula a posição ignorando itens já vistos', () => {
    // scores: item 2 é o alvo; item 1 tem score maior mas já foi visto
    expect(rankOf([0, 9, 5, 7], 2, new Set([0, 1]))).toBe(1);
    expect(rankingMetrics([0, 1, 20], 10).hitRateAtK).toBeCloseTo(2 / 3);
  });
});

describe('dataset', () => {
  it('separa o último item de usuários de teste e nunca de usuários do app', () => {
    const inter: Interaction[] = [];
    for (let u = 0; u < 50; u++) for (let m = 1; m <= 6; m++) inter.push({ userKey: `ml:${u}`, movieId: m, ts: m });
    for (let m = 1; m <= 6; m++) inter.push({ userKey: 'app:abc', movieId: m, ts: m });
    for (let m = 1; m <= 6; m++) inter.push({ userKey: 'couple:b:a', movieId: m, ts: m });
    for (let m = 1; m <= 6; m++) inter.push({ userKey: 'friends:b:a', movieId: m, ts: m });
    const data = buildTrainingSet(inter, { minItemInteractions: 1, minUserInteractions: 3, testFraction: 0.5 });
    expect(data.test.length).toBeGreaterThan(0);
    const appUser = data.userKeys.indexOf('app:abc');
    const coupleUser = data.userKeys.indexOf('couple:b:a');
    const friendsUser = data.userKeys.indexOf('friends:b:a');
    expect(friendsUser).toBeGreaterThanOrEqual(0);
    expect(data.test.some((t) => t.user === appUser || t.user === coupleUser || t.user === friendsUser)).toBe(false);

    const thin = buildTrainingSet(
      [
        { userKey: 'couple:a:b', movieId: 1, ts: 1 },
        { userKey: 'friends:a:b', movieId: 1, ts: 1 },
        ...inter.filter((it) => it.userKey.startsWith('ml:')),
      ],
      { minItemInteractions: 1, minUserInteractions: 5, testFraction: 0 },
    );
    expect(thin.userKeys).toContain('couple:a:b');
    expect(thin.userKeys).toContain('friends:a:b');
    for (const t of data.test) expect(data.movieIds[t.target]).toBe(6); // último por timestamp
  });
});

/**
 * Mundo sintético: 3 gêneros. Dentro de cada gênero, metade das pessoas
 * curte a primeira leva de filmes e a outra metade a segunda.
 * Os primeiros de cada leva são mais vistos. O modelo precisa achar o lado
 * certo, não só o filme mais famoso do gênero.
 */
function syntheticWorld(seed = 1) {
  const rand = mulberry32(seed);
  const tribes = ['horror', 'romance', 'science_fiction'] as const;
  const moviesPerTribe = 40;
  const movieGenre = new Map<number, string>();
  tribes.forEach((g, t) => {
    for (let i = 0; i < moviesPerTribe; i++) movieGenre.set(t * moviesPerTribe + i + 1, g);
  });
  const interactions: Interaction[] = [];
  for (let u = 0; u < 300; u++) {
    const tribe = u % 3;
    const side = Math.floor(u / 3) % 2;
    const half = moviesPerTribe / 2;
    for (let k = 0; k < 12; k++) {
      const i = Math.floor(rand() ** 2 * half) + side * half;
      interactions.push({ userKey: `ml:${u}`, movieId: tribe * moviesPerTribe + i + 1, ts: k });
    }
  }
  return { interactions, movieGenre };
}

describe('lançamentos', () => {
  it('2 curtidas de usuários diferentes do Cinex bastam pra o filme ter vetor próprio', () => {
    const interactions: Interaction[] = [];
    // 6 usuários do MovieLens com 5 filmes antigos cada
    for (let u = 0; u < 6; u++) for (let m = 1; m <= 5; m++) interactions.push({ userKey: `ml:${u}`, movieId: m, ts: m });
    // lançamento 100: 2 usuários do app. Filme 200: 2 curtidas, mas do mesmo usuário (não conta duas vezes).
    for (const u of ['a', 'b']) {
      for (let m = 1; m <= 4; m++) interactions.push({ userKey: `app:${u}`, movieId: m, ts: m });
      interactions.push({ userKey: `app:${u}`, movieId: 100, ts: 10 });
    }
    interactions.push({ userKey: 'app:a', movieId: 200, ts: 11 }, { userKey: 'app:a', movieId: 200, ts: 12 });

    const data = buildTrainingSet(interactions, { minItemInteractions: 5, minUserInteractions: 5, testFraction: 0 });
    expect(data.indexOfMovie.has(100)).toBe(true);
    expect(data.indexOfMovie.has(200)).toBe(false);

    const strict = buildTrainingSet(interactions, { minItemInteractions: 5, minAppItemInteractions: 3, testFraction: 0 });
    expect(strict.indexOfMovie.has(100)).toBe(false);
  });

  it('bônus de novidade cai pela metade a cada 2 anos', () => {
    expect(recencyBoost(2026, 2026)).toBeCloseTo(0.04);
    expect(recencyBoost(2024, 2026)).toBeCloseTo(0.02);
    expect(recencyBoost(2027, 2026)).toBeCloseTo(0.04);
    expect(recencyBoost(1999, 2026)).toBeLessThan(0.001);
    expect(recencyBoost(null, 2026)).toBe(0);
  });

  it('lançamento parecido passa na frente de clássico um pouco mais parecido', () => {
    const ranked = rankWithRecency(
      [
        { movie: { id: 1, releaseYear: 1999 }, score: 0.97 },
        { movie: { id: 2, releaseYear: 2026 }, score: 0.95 },
        { movie: { id: 3, releaseYear: 2026 }, score: 0.80 },
      ],
      2026,
    );
    expect(ranked.map((r) => r.movie.id)).toEqual([2, 1, 3]);
  });
});

describe('clássicos', () => {
  it('bônus de clássico exige 25 anos e nota 7.5, e chega ao teto na nota 8.5', () => {
    expect(classicBoost(1972, 9.2, 2026)).toBeCloseTo(0.04);
    expect(classicBoost(1994, 8.0, 2026)).toBeCloseTo(0.02);
    expect(classicBoost(1994, 7.4, 2026)).toBe(0);
    expect(classicBoost(2010, 8.8, 2026)).toBe(0); // bom, mas ainda não é clássico
    expect(classicBoost(1972, null, 2026)).toBe(0);
  });

  it('valoriza os dois extremos: lançamento e clássico aclamado passam do filme do meio', () => {
    const ranked = rankWithBoosts(
      [
        { movie: { id: 1, releaseYear: 2012 }, score: 0.96 }, // do meio, um pouco mais parecido
        { movie: { id: 2, releaseYear: 1972 }, score: 0.94 }, // clássico nota 9.2
        { movie: { id: 3, releaseYear: 2026 }, score: 0.935 }, // lançamento
        { movie: { id: 4, releaseYear: 1985 }, score: 0.95 }, // antigo, nota 6.0: sem bônus
      ],
      new Map([[1, 7.9], [2, 9.2], [4, 6.0]]),
      2026,
    );
    expect(ranked.map((r) => r.movie.id)).toEqual([2, 3, 1, 4]);
  });
});

describe('gosto declarado e casal', () => {
  it('mistura os vetores no meio e mantém a norma', () => {
    const mid = blendVectors([1, 0], [0, 1]);
    expect(mid[0]).toBeCloseTo(Math.SQRT1_2);
    expect(mid[1]).toBeCloseTo(Math.SQRT1_2);
    expect(coupleUserKey('b', 'a')).toBe('couple:a:b');
    expect(friendsUserKey('b', 'a')).toBe('friends:a:b');
  });

  it('prefere o filme que acerta os dois lados', () => {
    const both = genreBridgeScore(['romance', 'action'], ['romance'], ['action']);
    const one = genreBridgeScore(['romance'], ['romance'], ['action']);
    expect(both).toBe(1);
    expect(one).toBeCloseTo(0.5);
    expect(withDeclaredGenres([], [0, 1])).toEqual([[0, 1]]);
    expect(withDeclaredGenres([[1, 0]], [0, 0])).toEqual([[1, 0]]);
  });
});

describe('embeddingLookup', () => {
  // No backend wasm o tf.gather nem tem gradiente ("UnsortedSegmentSum not registered"),
  // então este lookup é obrigatório lá. Conferimos contra a conta feita à mão.
  it('devolve as linhas certas e soma o gradiente de índices repetidos', () => {
    const tableData = [
      [1, 2],
      [3, 4],
      [5, 6],
    ];
    const table = tf.variable(tf.tensor2d(tableData));
    const ids = [0, 2, 2];
    const weights = [
      [1, 10],
      [2, 20],
      [3, 30],
    ];
    const idsT = tf.tensor1d(ids, 'int32');
    const { value, grads } = tf.variableGrads(
      () => embeddingLookup(table as tf.Tensor2D, idsT).mul(tf.tensor2d(weights)).sum() as tf.Scalar,
      [table],
    );
    // valor: soma(tabela[ids] * pesos)
    const expectedValue = ids.reduce((s, id, i) => s + tableData[id]![0]! * weights[i]![0]! + tableData[id]![1]! * weights[i]![1]!, 0);
    expect(value.dataSync()[0]).toBeCloseTo(expectedValue, 4);
    // gradiente: linha 0 recebe pesos[0]; linha 1 nada; linha 2 recebe pesos[1] + pesos[2]
    expect(Array.from(Object.values(grads)[0]!.dataSync())).toEqual([1, 10, 0, 0, 5, 50]);
  });
});

describe('negativos parecidos', () => {
  it('sorteia outro filme do mesmo gênero e pula o que a pessoa já curtiu', () => {
    const features = [
      itemFeatures({ genres: [] }),
      itemFeatures({ genres: ['horror'] }),
      itemFeatures({ genres: ['horror'] }),
      itemFeatures({ genres: ['romance'] }),
      itemFeatures({ genres: ['horror'] }),
    ];
    const buckets = genreBuckets(features);
    const horror = features[1]!.findIndex((value) => value > 0);
    const rand = mulberry32(2);
    const picked = new Set<number>();
    for (let i = 0; i < 20; i++) {
      for (const item of pickSimilarNegatives(1, new Set([1, 2]), buckets, [horror], 2, rand)) picked.add(item);
    }
    expect([...picked].sort()).toEqual([4]);
  });
});

describe('Two-Tower', () => {
  it('a torre do usuário em JS puro dá o mesmo resultado que a do TF.js', () => {
    const features = [itemFeatures({ genres: [] }), ...[1, 2, 3].map((i) => itemFeatures({ genres: i === 1 ? ['drama'] : ['comedy'], releaseYear: 2000 + i }))];
    const model = new TwoTowerModel(features, { embeddingDim: 8, idDim: 4, hidden: 16, historySize: 5 });
    const history = [1, 3];

    const tfUser = model.userTowerFromHistories([history]);
    const expected = Array.from(tfUser.dataSync());
    tfUser.dispose();

    const itemVecs = model.allItemVectors();
    const vecs = itemVecs.arraySync() as number[][];
    itemVecs.dispose();
    const js = userVector(
      model.exportUserTower(),
      history.map((i) => vecs[i]!),
      history.map((i) => features[i]!.slice(0, GENRE_DIM)),
    );

    js.forEach((v, i) => expect(v).toBeCloseTo(expected[i]!, 4));
    model.dispose();
  });

  it('aprende o lado do gênero e bate os populares daquele clima', async () => {
    const { interactions, movieGenre } = syntheticWorld();
    const data = buildTrainingSet(interactions, { minItemInteractions: 1, minUserInteractions: 3, testFraction: 0.3 });
    const features = data.movieIds.map((id) => itemFeatures({ genres: id ? [movieGenre.get(id)!] : [] }));

    const before = tf.memory().numTensors;
    const { model, lossHistory } = await trainTwoTower(data, features, {
      epochs: 8,
      batchSize: 64,
      config: { embeddingDim: 16, idDim: 8, hidden: 32, historySize: 10 },
    });

    expect(lossHistory.at(-1)!).toBeLessThan(lossHistory[0]!);
    const result = evaluate(model, data, 10);
    expect(result.similar.model.hitRateAtK).toBeGreaterThan(result.similar.popularityBaseline.hitRateAtK);

    model.dispose();
    expect(tf.memory().numTensors).toBeLessThanOrEqual(before); // sem vazamento de tensores
  }, 60_000);
});
