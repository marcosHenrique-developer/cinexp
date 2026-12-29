import {
  couples,
  favorites,
  modelRuns,
  movieCast,
  movieEmbeddings,
  movieExternalRatings,
  movieSuggestions,
  movies,
  people,
  profiles,
  series,
  seriesEmbeddings,
  ratings,
  searchSignals,
  userEmbeddings,
  type Db,
} from '@cinex/db';
import {
  buildTrainingSet,
  coupleUserKey,
  friendsUserKey,
  itemFeatures,
  type Interaction,
  type ItemContent,
} from '@cinex/ml';
import { TwoTowerModel, evaluate, trainTwoTower, type TwoTowerConfig } from '@cinex/ml/train';
import * as tf from '@tensorflow/tfjs';
import { and, asc, eq, gte, inArray, isNotNull, lte, ne, sql } from 'drizzle-orm';
import { assertDataset, readPositiveRatings, type RatingFilter } from './movielens';

export interface TrainJobOptions {
  /** Pasta do MovieLens (opcional: dá pra treinar só com dados do app, quando houver volume). */
  dataset?: string;
  epochs: number;
  batchSize: number;
  minItemInteractions: number;
  minUserInteractions: number;
  /** Curtidas de usuários diferentes do Cinex que bastam pra um filme ter vetor próprio. */
  minAppItemInteractions?: number;
  ratingFilter: RatingFilter;
  /** Publica mesmo se não bater o baseline (pra testes). */
  force: boolean;
  maxExamplesPerEpoch?: number;
  config?: Partial<TwoTowerConfig>;
  log?: (msg: string) => void;
}

/**
 * Pipeline completo de treino:
 *   dados (MovieLens + Cinex) -> treino -> avaliação vs. baseline -> publicação no pgvector
 */
export async function runTraining(db: Db, opts: TrainJobOptions) {
  const log = opts.log ?? console.log;
  const version = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '');
  const { log: _log, ...loggable } = opts;
  const params = { ...loggable, backend: tf.getBackend() };

  // ---------- 1. Interações ----------
  const interactions: Interaction[] = [];
  if (opts.dataset) {
    assertDataset(opts.dataset);
    const mlRows = await db
      .select({ id: movies.id, ml: movies.movielensId })
      .from(movies)
      .where(isNotNull(movies.movielensId));
    if (!mlRows.length) throw new Error('Nenhum filme com movielensId. Rode antes: movielens:import');
    const movieIdByMl = new Map(mlRows.map((r) => [r.ml!, r.id]));
    for await (const it of readPositiveRatings(opts.dataset, movieIdByMl, opts.ratingFilter)) interactions.push(it);
    log(`MovieLens: ${interactions.length.toLocaleString('pt-BR')} interações positivas`);
  }
  const appInteractions = await loadAppInteractions(db, opts.ratingFilter.minRating);
  const tasteInteractions = await loadTasteInteractions(db);
  const personal = [...appInteractions, ...tasteInteractions];
  const coupleInteractions = await loadCoupleInteractions(db, personal);
  const friendInteractions = await loadFriendInteractions(db, opts.ratingFilter.minRating);
  interactions.push(...personal, ...coupleInteractions, ...friendInteractions);
  log(`Cinex: ${personal.length} interações positivas (${tasteInteractions.length} de gosto declarado)`);
  if (coupleInteractions.length) log(`Casais: ${coupleInteractions.length} interações de variação (gosto dos dois + buscas a dois)`);
  if (friendInteractions.length) log(`Amigos: ${friendInteractions.length} interações de sugestões aceitas`);

  const data = buildTrainingSet(interactions, {
    minItemInteractions: opts.minItemInteractions,
    minUserInteractions: opts.minUserInteractions,
    minAppItemInteractions: opts.minAppItemInteractions,
  });
  log(
    `Treino: ${data.userKeys.length} usuários, ${data.movieIds.length - 1} filmes, ${data.test.length} usuários de teste`,
  );

  // ---------- 2. Features de conteúdo ----------
  const contentById = await loadContent(db, data.movieIds.slice(1));
  const features = data.movieIds.map((id, i) => itemFeatures(i === 0 ? { genres: [] } : (contentById.get(id) ?? { genres: [] })));

  const [run] = await db.insert(modelRuns).values({ version, status: 'running', params }).returning();
  try {
    // ---------- 3. Treino ----------
    const { model, lossHistory } = await trainTwoTower(data, features, {
      epochs: opts.epochs,
      batchSize: opts.batchSize,
      maxExamplesPerEpoch: opts.maxExamplesPerEpoch,
      config: opts.config,
      onEpochEnd: ({ epoch, loss, seconds, steps }) =>
        log(`  época ${String(epoch).padStart(2)}/${opts.epochs}  loss=${loss.toFixed(4)}  ${steps} passos  (${seconds.toFixed(1)}s)`),
    });

    // ---------- 4. Avaliação ----------
    const result = evaluate(model, data, 10);
    const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
    log(
      `Catálogo  HitRate@10  modelo=${pct(result.catalog.model.hitRateAtK)}  populares=${pct(result.catalog.popularityBaseline.hitRateAtK)}`,
    );
    log(
      `Parecidos HitRate@10  modelo=${pct(result.similar.model.hitRateAtK)}  populares do clima=${pct(result.similar.popularityBaseline.hitRateAtK)}`,
    );
    log(`Parecidos NDCG@10     modelo=${result.similar.model.ndcgAtK.toFixed(4)}  populares do clima=${result.similar.popularityBaseline.ndcgAtK.toFixed(4)}`);
    const beatsBaseline = result.similar.model.hitRateAtK > result.similar.popularityBaseline.hitRateAtK;
    const publish = beatsBaseline || opts.force || data.test.length === 0;
    const metrics = { ...result, lossHistory, users: data.userKeys.length, items: data.movieIds.length - 1 };

    // ---------- 5. Publicação ----------
    if (publish) {
      const written = await publishModel(db, model, data.movieIds, version, contentById);
      log(`Publicado: ${written.movies} vetores de filmes, ${written.series} vetores de séries, ${written.users} vetores de usuários`);
    } else {
      log('NÃO publicado: entre filmes do mesmo clima, o modelo não bateu os mais populares (use --force pra publicar mesmo assim)');
    }

    await db
      .update(modelRuns)
      .set({ status: 'completed', published: publish, metrics, userTower: model.exportUserTower(), finishedAt: new Date() })
      .where(eq(modelRuns.id, run!.id));
    model.dispose();
    return { version, published: publish, metrics };
  } catch (err) {
    await db
      .update(modelRuns)
      .set({ status: 'failed', error: String(err), finishedAt: new Date() })
      .where(eq(modelRuns.id, run!.id));
    throw err;
  }
}

async function loadAppInteractions(db: Db, minRating: number): Promise<Interaction[]> {
  const [favs, rated] = await Promise.all([
    db.select({ u: favorites.userId, m: favorites.movieId, at: favorites.createdAt }).from(favorites),
    db
      .select({ u: ratings.userId, m: ratings.movieId, at: ratings.updatedAt })
      .from(ratings)
      .where(gte(ratings.score, minRating)),
  ]);
  return [...favs, ...rated].map((r) => ({ userKey: `app:${r.u}`, movieId: r.m, ts: r.at.getTime() / 1000 }));
}

/** Filmes marcados no perfil ou na boas-vindas contam como curtida no próximo treino. */
async function loadTasteInteractions(db: Db): Promise<Interaction[]> {
  const rows = await db
    .select({ id: profiles.id, movieIds: profiles.favoriteMovieIds, at: profiles.updatedAt })
    .from(profiles);
  const out: Interaction[] = [];
  for (const row of rows) {
    const ts = row.at.getTime() / 1000;
    for (const movieId of row.movieIds) out.push({ userKey: `app:${row.id}`, movieId, ts });
  }
  return out;
}

/**
 * Usuário sintético do casal: histórico dos dois mais os filmes buscados na tela
 * de assistir juntos (comédia romântica, por exemplo). O vetor dele fica no meio.
 */
async function loadCoupleInteractions(db: Db, personal: Interaction[]): Promise<Interaction[]> {
  const pairs = await db
    .select({ a: couples.requesterId, b: couples.partnerId })
    .from(couples)
    .where(eq(couples.status, 'active'));
  if (!pairs.length) return [];

  const byUser = new Map<string, Interaction[]>();
  for (const it of personal) {
    if (!it.userKey.startsWith('app:')) continue;
    const id = it.userKey.slice(4);
    const list = byUser.get(id);
    if (list) list.push(it);
    else byUser.set(id, [it]);
  }

  const signals = await db
    .select({ userId: searchSignals.userId, movieId: searchSignals.movieId, at: searchSignals.createdAt })
    .from(searchSignals);

  const out: Interaction[] = [];
  for (const pair of pairs) {
    const key = coupleUserKey(pair.a, pair.b);
    for (const id of [pair.a, pair.b]) {
      for (const it of byUser.get(id) ?? []) out.push({ userKey: key, movieId: it.movieId, ts: it.ts });
    }
    for (const signal of signals) {
      if (signal.userId === pair.a || signal.userId === pair.b) {
        out.push({ userKey: key, movieId: signal.movieId, ts: signal.at.getTime() / 1000 });
      }
    }
  }
  return out;
}

/**
 * Par de amigos no treino: sugestão já enviada que quem recebeu aceitou
 * depois (favorito ou nota alta). As duas direções usam a mesma chave.
 * O filme já entra no histórico de cada pessoa via favorito ou nota.
 */
async function loadFriendInteractions(db: Db, minRating: number): Promise<Interaction[]> {
  const [sent, favs, rated] = await Promise.all([
    db
      .select({
        from: movieSuggestions.fromUserId,
        to: movieSuggestions.toUserId,
        movieId: movieSuggestions.movieId,
        at: movieSuggestions.createdAt,
      })
      .from(movieSuggestions)
      .where(eq(movieSuggestions.status, 'sent')),
    db.select({ u: favorites.userId, m: favorites.movieId, at: favorites.createdAt }).from(favorites),
    db
      .select({ u: ratings.userId, m: ratings.movieId, at: ratings.updatedAt })
      .from(ratings)
      .where(gte(ratings.score, minRating)),
  ]);

  const likes = new Map<string, number[]>();
  const addLike = (userId: string, movieId: number, at: Date) => {
    const key = `${userId}:${movieId}`;
    const list = likes.get(key);
    const ts = at.getTime();
    if (list) list.push(ts);
    else likes.set(key, [ts]);
  };
  for (const row of favs) addLike(row.u, row.m, row.at);
  for (const row of rated) addLike(row.u, row.m, row.at);

  const out: Interaction[] = [];
  for (const row of sent) {
    const times = likes.get(`${row.to}:${row.movieId}`);
    if (!times) continue;
    const sentAt = row.at.getTime();
    const accepted = times.filter((ts) => ts >= sentAt);
    if (!accepted.length) continue;
    out.push({
      userKey: friendsUserKey(row.from, row.to),
      movieId: row.movieId,
      ts: Math.min(...accepted) / 1000,
    });
  }
  return out;
}

/** Gêneros, ano e nota externa (IMDb se houver, senão TMDB) de cada filme. */
async function loadContent(db: Db, movieIds: number[]): Promise<Map<number, ItemContent>> {
  const out = new Map<number, ItemContent>();
  for (let i = 0; i < movieIds.length; i += 5000) {
    const ids = movieIds.slice(i, i + 5000);
    const rows = await db
      .select({
        id: movies.id,
        genres: movies.genres,
        year: movies.releaseYear,
        imdb: sql<number | null>`max(${movieExternalRatings.score}) filter (where ${movieExternalRatings.source} = 'imdb')`,
        tmdb: sql<number | null>`max(${movieExternalRatings.score}) filter (where ${movieExternalRatings.source} = 'tmdb')`,
      })
      .from(movies)
      .leftJoin(movieExternalRatings, eq(movieExternalRatings.movieId, movies.id))
      .where(inArray(movies.id, ids))
      .groupBy(movies.id);
    for (const r of rows) out.set(r.id, { genres: r.genres, releaseYear: r.year, externalScore: r.imdb ?? r.tmdb });
  }
  const actors = await loadLeadActors(db, movieIds);
  for (const [id, content] of out) content.actorIds = actors.get(id) ?? [];
  return out;
}

/** Até 5 protagonistas por filme, na ordem do crédito. */
async function loadLeadActors(db: Db, movieIds: number[]) {
  const out = new Map<number, number[]>();
  for (let i = 0; i < movieIds.length; i += 5000) {
    const ids = movieIds.slice(i, i + 5000);
    if (!ids.length) continue;
    const rows = await db
      .select({ movieId: movieCast.movieId, tmdbId: people.tmdbId })
      .from(movieCast)
      .innerJoin(people, eq(people.id, movieCast.personId))
      .where(and(inArray(movieCast.movieId, ids), lte(movieCast.billingOrder, 4)))
      .orderBy(asc(movieCast.billingOrder));
    for (const row of rows) {
      const list = out.get(row.movieId) ?? [];
      if (list.length < 5) list.push(row.tmdbId);
      out.set(row.movieId, list);
    }
  }
  return out;
}

/**
 * Grava os vetores no pgvector e marca este modelo como o publicado.
 *  - filmes do vocabulário: vetor completo (id + conteúdo)
 *  - qualquer outro filme do catálogo com gênero (lançamentos do TMDB, mesmo antes do
 *    enriquecimento, e filmes do MovieLens com poucas curtidas): vetor só pelo conteúdo
 *  - usuários do Cinex: vetor pela torre do usuário
 */
async function publishModel(
  db: Db,
  model: TwoTowerModel,
  movieIds: number[],
  version: string,
  contentById: Map<number, ItemContent>,
) {
  const vectors = new Map<number, number[]>();

  const vocabVecs = model.allItemVectors();
  const arr = vocabVecs.arraySync() as number[][];
  vocabVecs.dispose();
  movieIds.forEach((id, i) => i > 0 && vectors.set(id, arr[i]!));

  const vocab = new Set(movieIds);
  const coldRows = await db
    .select({ id: movies.id, genres: movies.genres, year: movies.releaseYear })
    .from(movies)
    .where(sql`cardinality(${movies.genres}) > 0`);
  const cold = coldRows.filter((r) => !vocab.has(r.id));
  const coldContent = await loadContent(db, cold.map((c) => c.id));
  for (let i = 0; i < cold.length; i += 2048) {
    const chunk = cold.slice(i, i + 2048);
    const out = tf.tidy(() =>
      model.itemTower(
        tf.zeros([chunk.length], 'int32') as tf.Tensor1D,
        tf.tensor2d(chunk.map((c) => itemFeatures(coldContent.get(c.id) ?? { genres: c.genres, releaseYear: c.year }))),
      ),
    );
    (out.arraySync() as number[][]).forEach((v, j) => vectors.set(chunk[j]!.id, v));
    out.dispose();
  }

  const seriesRows = await db
    .select({ id: series.id, genres: series.genres, year: series.year, score: series.voteAverage })
    .from(series)
    .where(sql`cardinality(${series.genres}) > 0`);
  const seriesVectors = new Map<number, number[]>();
  for (let i = 0; i < seriesRows.length; i += 2048) {
    const chunk = seriesRows.slice(i, i + 2048);
    const out = tf.tidy(() =>
      model.itemTower(
        tf.zeros([chunk.length], 'int32') as tf.Tensor1D,
        tf.tensor2d(chunk.map((row) => itemFeatures({ genres: row.genres, releaseYear: row.year, externalScore: row.score }))),
      ),
    );
    (out.arraySync() as number[][]).forEach((v, j) => seriesVectors.set(chunk[j]!.id, v));
    out.dispose();
  }

  // Vetores dos usuários do app (mesma conta que a API faz em tempo real).
  const indexOfMovie = new Map(movieIds.map((id, i) => [id, i]));
  const appInteractions = [...(await loadAppInteractions(db, 4)), ...(await loadTasteInteractions(db))];
  const histories = new Map<string, number[]>();
  for (const it of appInteractions.sort((a, b) => a.ts - b.ts)) {
    if (!it.userKey.startsWith('app:')) continue;
    const idx = indexOfMovie.get(it.movieId);
    if (idx === undefined) continue;
    const userId = it.userKey.slice(4);
    const seq = histories.get(userId) ?? [];
    if (!seq.includes(idx)) histories.set(userId, [...seq, idx]);
  }
  const userIds = [...histories.keys()];
  const userVecs = userIds.length ? model.userTowerFromHistories(userIds.map((u) => histories.get(u)!)) : null;
  const userArr = (userVecs?.arraySync() as number[][] | undefined) ?? [];
  userVecs?.dispose();

  await db.transaction(async (tx) => {
    const movieRows = [...vectors].map(([movieId, embedding]) => ({ movieId, embedding, modelVersion: version }));
    for (let i = 0; i < movieRows.length; i += 1000) {
      await tx
        .insert(movieEmbeddings)
        .values(movieRows.slice(i, i + 1000))
        .onConflictDoUpdate({
          target: movieEmbeddings.movieId,
          set: { embedding: sql.raw('excluded.embedding'), modelVersion: version, updatedAt: new Date() },
        });
    }
    await tx.delete(movieEmbeddings).where(ne(movieEmbeddings.modelVersion, version));

    const seriesEmbedRows = [...seriesVectors].map(([seriesId, embedding]) => ({ seriesId, embedding, modelVersion: version }));
    for (let i = 0; i < seriesEmbedRows.length; i += 1000) {
      await tx
        .insert(seriesEmbeddings)
        .values(seriesEmbedRows.slice(i, i + 1000))
        .onConflictDoUpdate({
          target: seriesEmbeddings.seriesId,
          set: { embedding: sql.raw('excluded.embedding'), modelVersion: version, updatedAt: new Date() },
        });
    }
    await tx.delete(seriesEmbeddings).where(ne(seriesEmbeddings.modelVersion, version));

    await tx.delete(userEmbeddings);
    if (userIds.length) {
      await tx
        .insert(userEmbeddings)
        .values(userIds.map((userId, i) => ({ userId, embedding: userArr[i]!, modelVersion: version })));
    }
    await tx.update(modelRuns).set({ published: false }).where(and(eq(modelRuns.published, true), ne(modelRuns.version, version)));
  });

  return { movies: vectors.size, series: seriesVectors.size, users: userIds.length };
}

