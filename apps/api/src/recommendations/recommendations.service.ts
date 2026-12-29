import {
  couples,
  favorites,
  getMovieVectors,
  modelRuns,
  movieCast,
  movieEmbeddings,
  movieExternalRatings,
  movies,
  nearestMovies,
  nearestUsers,
  people,
  profiles,
  ratings,
  upsertUserEmbedding,
  watchlist,
  type Db,
  type Movie,
} from '@cinex/db';
import { actorBoost, blendVectors, genreBridgeScore, rankWithBoosts, genreMultiHot, isGenre, userVector, withDeclaredGenres, type UserTowerWeights } from '@cinex/ml';
import { DB } from '../tokens';
import { Inject, Injectable } from '@nestjs/common';
import { and, arrayOverlaps, asc, desc, eq, gte, inArray, isNotNull, lte, ne, notInArray, or, sql } from 'drizzle-orm';

/** Nota mínima (0.5–5) pra uma avaliação contar como "curtiu". Igual ao treino. */
export const LIKE_THRESHOLD = 4;
const HISTORY_SIZE = 30;
const MODEL_CACHE_MS = 60_000;

interface PublishedModel {
  version: string;
  userTower: UserTowerWeights;
}

/**
 * Recomendação em tempo real:
 *  1. pega o modelo publicado (pesos da torre do usuário)
 *  2. monta o vetor do usuário a partir dos vetores dos filmes que ele curtiu
 *  3. busca no pgvector os filmes mais próximos desse vetor
 * Sem modelo ou sem histórico, usa o gosto declarado (gêneros, filmes ou os dois)
 * e, se houver casal ativo, a média dos dois vetores. Sem nada disso, cai pros populares.
 */
@Injectable()
export class RecommendationService {
  private cache: { at: number; model: PublishedModel | null } | null = null;

  constructor(@Inject(DB) private readonly db: Db) {}

  async publishedModel(): Promise<PublishedModel | null> {
    if (this.cache && Date.now() - this.cache.at < MODEL_CACHE_MS) return this.cache.model;
    const run = await this.db.query.modelRuns.findFirst({
      where: eq(modelRuns.published, true),
      orderBy: desc(modelRuns.finishedAt),
    });
    const model = run?.userTower ? { version: run.version, userTower: run.userTower as UserTowerWeights } : null;
    this.cache = { at: Date.now(), model };
    return model;
  }

  /** Filmes que o usuário curtiu (favoritos + notas altas), mais recentes primeiro. */
  async likedMovieIds(userId: string, limit = HISTORY_SIZE): Promise<number[]> {
    const rows = await this.db.execute<{ movie_id: number }>(sql`
      SELECT movie_id FROM (
        SELECT movie_id, created_at AS at FROM ${favorites} WHERE user_id = ${userId}
        UNION ALL
        SELECT movie_id, updated_at AS at FROM ${ratings} WHERE user_id = ${userId} AND score >= ${LIKE_THRESHOLD}
      ) t
      GROUP BY movie_id
      ORDER BY max(at) DESC
      LIMIT ${limit}
    `);
    return rows.map((r) => Number(r.movie_id));
  }

  /** Curtidas, notas, filmes declarados e os que a pessoa marcou como assistidos. */
  async seenMovieIds(userId: string): Promise<number[]> {
    const [favs, rated, taste, watched] = await Promise.all([
      this.db.select({ id: favorites.movieId }).from(favorites).where(eq(favorites.userId, userId)),
      this.db.select({ id: ratings.movieId }).from(ratings).where(eq(ratings.userId, userId)),
      this.declaredTaste(userId),
      this.db
        .select({ id: watchlist.movieId })
        .from(watchlist)
        .where(and(eq(watchlist.userId, userId), isNotNull(watchlist.watchedAt))),
    ]);
    return [
      ...new Set([
        ...favs.map((r) => r.id),
        ...rated.map((r) => r.id),
        ...taste.movieIds,
        ...watched.map((r) => r.id),
      ]),
    ];
  }

  /**
   * Vetor do usuário. Filmes favoritos e curtidas entram no histórico;
   * gêneros favoritos puxam a média. Só com gêneros, usa filmes populares
   * desses gêneros como protótipo. null = sem modelo publicado, ou sem filme e sem gênero.
   */
  async userVector(userId: string): Promise<{ vector: number[]; modelVersion: string; declaredOnly: boolean } | null> {
    const model = await this.publishedModel();
    if (!model) return null;
    const taste = await this.declaredTaste(userId);
    const liked = await this.likedMovieIds(userId);
    const ids = mergeIds(taste.movieIds, liked).slice(0, HISTORY_SIZE);
    let vectors = await getMovieVectors(this.db, ids, model.version);
    let withVector = ids.filter((id) => vectors.has(id));

    if (!withVector.length && taste.genres.length) {
      const prototypes = await this.prototypeMovieIds(taste.genres);
      vectors = await getMovieVectors(this.db, prototypes, model.version);
      withVector = prototypes.filter((id) => vectors.has(id));
    }
    if (!withVector.length && !taste.genres.length) return null;

    const genreRows = withVector.length
      ? await this.db.select({ id: movies.id, genres: movies.genres }).from(movies).where(inArray(movies.id, withVector))
      : [];
    const genresById = new Map(genreRows.map((r) => [r.id, r.genres]));
    const vector = userVector(
      model.userTower,
      withVector.map((id) => vectors.get(id)!),
      withDeclaredGenres(
        withVector.map((id) => genreMultiHot(genresById.get(id) ?? [])),
        genreMultiHot(taste.genres),
      ),
    );
    await upsertUserEmbedding(this.db, userId, vector, model.version);
    return { vector, modelVersion: model.version, declaredOnly: liked.length === 0 };
  }

  async recommend(userId: string | null, page: { limit: number; offset: number }) {
    const { limit, offset } = page;
    if (!userId) return { source: 'popular' as const, modelVersion: null, items: await this.popular(limit, [], offset) };

    const couple = await this.activePartner(userId);
    const favoriteActors = await this.favoriteActorIds(userId, couple);
    const seen = couple
      ? [...new Set([...(await this.seenMovieIds(userId)), ...(await this.seenMovieIds(couple))])]
      : await this.seenMovieIds(userId);

    if (couple) {
      const blended = await this.coupleVector(userId, couple);
      if (blended) {
        const pool = await this.nearest(blended.vector, limit * 3, seen, offset, favoriteActors);
        const [sideA, sideB] = await Promise.all([this.tasteGenres(userId), this.tasteGenres(couple)]);
        return {
          source: 'couple' as const,
          modelVersion: blended.modelVersion,
          items: preferBridge(pool, sideA, sideB).slice(0, limit),
        };
      }
      const [sideA, sideB] = await Promise.all([this.tasteGenres(userId), this.tasteGenres(couple)]);
      const genres = [...new Set([...sideA, ...sideB])];
      if (genres.length) {
        const pool = await this.moviesInGenres(genres, limit * 3, seen, offset);
        return { source: 'couple' as const, modelVersion: null, items: preferBridge(pool, sideA, sideB).slice(0, limit) };
      }
    }

    const uv = await this.userVector(userId);
    if (uv) {
      const pool = await this.nearest(uv.vector, limit * 3, seen, offset, favoriteActors);
      const declared = (await this.declaredTaste(userId)).genres;
      const items = declared.length ? preferBridge(pool, declared, declared) : pool;
      return {
        source: uv.declaredOnly ? ('taste' as const) : ('model' as const),
        modelVersion: uv.modelVersion,
        items: items.slice(0, limit),
      };
    }

    const genres = await this.tasteGenres(userId);
    if (genres.length) {
      return { source: 'taste' as const, modelVersion: null, items: await this.moviesInGenres(genres, limit, seen, offset) };
    }
    return { source: 'popular' as const, modelVersion: null, items: await this.popular(limit, seen, offset) };
  }

  /**
   * Filmes parecidos com o que a busca encontrou.
   * Com `intent = date`, reordena pelo meio do gosto do casal.
   */
  async searchSuggestions(
    seedMovieIds: number[],
    seedGenres: readonly (readonly string[])[],
    limit: number,
    userId: string | null,
    intent?: 'date',
  ) {
    const exclude = new Set(seedMovieIds);
    let rows = seedMovieIds[0] ? await this.similarMovies(seedMovieIds[0], Math.min(limit * 3, 50)) : [];
    rows = rows.filter((row) => !exclude.has(row.movie.id));
    const seed = [...new Set(seedGenres.flat().filter(isGenre))];
    const sides = intent === 'date' && userId ? await this.coupleSides(userId) : null;
    const ranked = rows
      .map((row) => ({
        ...row,
        rank:
          genreBridgeScore(row.movie.genres, seed, seed) *
          (sides ? genreBridgeScore(row.movie.genres, sides.a, sides.b) : 1),
      }))
      .sort((a, b) => b.rank - a.rank || b.score - a.score || (b.movie.popularity ?? 0) - (a.movie.popularity ?? 0));
    return ranked.slice(0, limit);
  }

  async popular(limit: number, exclude: number[] = [], offset = 0) {
    const rows = await this.db
      .select()
      .from(movies)
      .where(exclude.length ? notInArray(movies.id, exclude) : undefined)
      // Filmes com pôster (já sincronizados com o TMDB) primeiro.
      .orderBy(sql`${movies.posterPath} IS NULL`, sql`${movies.popularity} DESC NULLS LAST`, movies.id)
      .limit(limit)
      .offset(offset);
    return rows.map((movie) => ({ movie, score: movie.popularity ?? 0 }));
  }

  async similarUsers(userId: string, limit: number, offset = 0) {
    const uv = await this.userVector(userId);
    if (!uv) return [];
    return nearestUsers(this.db, uv.vector, { limit, offset, excludeUserId: userId });
  }

  /** Filmes parecidos: vizinhos no pgvector; sem vetor, cai pra "mesmos gêneros". */
  async similarMovies(movieId: number, limit: number, offset = 0) {
    const [own] = await this.db
      .select({ embedding: movieEmbeddings.embedding })
      .from(movieEmbeddings)
      .where(eq(movieEmbeddings.movieId, movieId));
    if (own) {
      const rows = await nearestMovies(this.db, own.embedding, { limit, offset, excludeMovieIds: [movieId] });
      return rows.map((r) => ({ movie: r.movie, score: r.similarity }));
    }
    const movie = await this.db.query.movies.findFirst({ where: eq(movies.id, movieId) });
    if (!movie?.genres.length) return [];
    const rows = await this.db
      .select()
      .from(movies)
      .where(and(arrayOverlaps(movies.genres, movie.genres), ne(movies.id, movieId), gte(movies.popularity, 0)))
      .orderBy(sql`${movies.popularity} DESC NULLS LAST`, movies.id)
      .limit(limit)
      .offset(offset);
    return rows.map((m) => ({ movie: m, score: 0 }));
  }

  /**
   * Vizinhos do vetor, com bônus pros lançamentos e pros clássicos aclamados.
   * Busca um grupo maior que o pedido pra os bônus terem de onde puxar.
   */
  private async nearest(
    vector: number[],
    limit: number,
    excludeMovieIds: number[],
    offset = 0,
    favoriteActors: ReadonlySet<number> = new Set(),
  ) {
    const rows = await nearestMovies(this.db, vector, {
      limit: Math.max(limit * 3, 60),
      offset,
      excludeMovieIds,
    });
    const scores = await this.externalScores(rows.map((row) => row.movie.id));
    let ranked = rankWithBoosts(
      rows.map((row) => ({ movie: row.movie, score: row.similarity })),
      scores,
    );
    if (favoriteActors.size) {
      const leads = await this.leadsByMovie(ranked.map((row) => row.movie.id));
      ranked = ranked
        .map((row) => ({
          ...row,
          score: row.score + actorBoost(leads.get(row.movie.id) ?? [], favoriteActors),
        }))
        .sort((a, b) => b.score - a.score);
    }
    return ranked.slice(0, limit);
  }

  /** Protagonistas (3 primeiros créditos) dos filmes que a pessoa curte. */
  private async favoriteActorIds(userId: string, partnerId: string | null) {
    const [mine, partner] = await Promise.all([
      this.likedMovieIds(userId),
      partnerId ? this.likedMovieIds(partnerId) : Promise.resolve([]),
    ]);
    const taste = await this.declaredTaste(userId);
    const ids = [...new Set([...mine, ...partner, ...taste.movieIds])];
    const leads = await this.leadsByMovie(ids);
    return new Set([...leads.values()].flat());
  }

  private async leadsByMovie(movieIds: number[]) {
    const out = new Map<number, number[]>();
    if (!movieIds.length) return out;
    const rows = await this.db
      .select({ movieId: movieCast.movieId, tmdbId: people.tmdbId, order: movieCast.billingOrder })
      .from(movieCast)
      .innerJoin(people, eq(people.id, movieCast.personId))
      .where(and(inArray(movieCast.movieId, movieIds), lte(movieCast.billingOrder, 2)))
      .orderBy(asc(movieCast.billingOrder));
    for (const row of rows) {
      const list = out.get(row.movieId) ?? [];
      list.push(row.tmdbId);
      out.set(row.movieId, list);
    }
    return out;
  }

  /** Nota externa 0–10 por filme: IMDb quando houver, senão TMDB. */
  private async externalScores(movieIds: number[]) {
    if (!movieIds.length) return new Map<number, number>();
    const rows = await this.db
      .select({
        id: movieExternalRatings.movieId,
        imdb: sql<number | null>`max(${movieExternalRatings.score}) filter (where ${movieExternalRatings.source} = 'imdb')`,
        tmdb: sql<number | null>`max(${movieExternalRatings.score}) filter (where ${movieExternalRatings.source} = 'tmdb')`,
      })
      .from(movieExternalRatings)
      .where(inArray(movieExternalRatings.movieId, movieIds))
      .groupBy(movieExternalRatings.movieId);
    const out = new Map<number, number>();
    for (const row of rows) {
      const score = row.imdb ?? row.tmdb;
      if (score != null) out.set(row.id, Number(score));
    }
    return out;
  }

  private async coupleVector(userId: string, partnerId: string) {
    const [mine, theirs] = await Promise.all([this.userVector(userId), this.userVector(partnerId)]);
    const modelVersion = mine?.modelVersion ?? theirs?.modelVersion;
    if (!modelVersion) return null;
    if (mine && theirs) return { vector: blendVectors(mine.vector, theirs.vector), modelVersion };
    const only = mine ?? theirs;
    return only ? { vector: only.vector, modelVersion } : null;
  }

  private async activePartner(userId: string) {
    const [row] = await this.db
      .select()
      .from(couples)
      .where(and(eq(couples.status, 'active'), or(eq(couples.requesterId, userId), eq(couples.partnerId, userId))))
      .limit(1);
    if (!row) return null;
    return row.requesterId === userId ? row.partnerId : row.requesterId;
  }

  private async declaredTaste(userId: string) {
    const profile = await this.db.query.profiles.findFirst({
      where: eq(profiles.id, userId),
      columns: { favoriteGenres: true, favoriteMovieIds: true },
    });
    return {
      genres: (profile?.favoriteGenres ?? []).filter(isGenre),
      movieIds: profile?.favoriteMovieIds ?? [],
    };
  }

  /** Gêneros declarados ou, na falta deles, os gêneros dos filmes de que a pessoa gosta. */
  private async tasteGenres(userId: string) {
    const taste = await this.declaredTaste(userId);
    if (taste.genres.length) return taste.genres;
    const ids = mergeIds(taste.movieIds, await this.likedMovieIds(userId));
    if (!ids.length) return [];
    const rows = await this.db.select({ genres: movies.genres }).from(movies).where(inArray(movies.id, ids));
    return [...new Set(rows.flatMap((row) => row.genres))].filter(isGenre);
  }

  private async coupleSides(userId: string) {
    const partnerId = await this.activePartner(userId);
    if (!partnerId) return null;
    const [a, b] = await Promise.all([this.tasteGenres(userId), this.tasteGenres(partnerId)]);
    return { a, b };
  }

  private async prototypeMovieIds(genres: string[]) {
    const rows = await this.db
      .select({ id: movies.id })
      .from(movies)
      .where(arrayOverlaps(movies.genres, genres))
      .orderBy(sql`${movies.popularity} DESC NULLS LAST`)
      .limit(HISTORY_SIZE);
    return rows.map((row) => row.id);
  }

  private async moviesInGenres(genres: string[], limit: number, exclude: number[], offset = 0) {
    const rows = await this.db
      .select()
      .from(movies)
      .where(exclude.length ? and(arrayOverlaps(movies.genres, genres), notInArray(movies.id, exclude)) : arrayOverlaps(movies.genres, genres))
      .orderBy(sql`${movies.posterPath} IS NULL`, sql`${movies.popularity} DESC NULLS LAST`, movies.id)
      .limit(limit)
      .offset(offset);
    return rows.map((movie) => ({ movie, score: movie.popularity ?? 0 }));
  }
}

type Scored = { movie: Movie; score: number };

function preferBridge(rows: Scored[], sideA: string[], sideB: string[]) {
  if (!sideA.length && !sideB.length) return rows;
  return [...rows].sort((a, b) => bridgeRank(b, sideA, sideB) - bridgeRank(a, sideA, sideB) || b.score - a.score);
}

function bridgeRank(row: Scored, sideA: string[], sideB: string[]) {
  return row.score * (0.5 + 0.5 * genreBridgeScore(row.movie.genres, sideA, sideB));
}

function mergeIds(first: readonly number[], second: readonly number[]) {
  const ids = [...first];
  for (const id of second) if (!ids.includes(id)) ids.push(id);
  return ids;
}
