import { and, cosineDistance, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { Db } from './client';
import { movieEmbeddings, movies, profiles, series, seriesEmbeddings, userEmbeddings } from './schema';

/**
 * Consultas no pgvector. Toda busca vetorial do projeto passa por aqui,
 * pra ficar fácil trocar o banco vetorial no futuro (ex.: Qdrant).
 */

export async function nearestMovies(
  db: Db,
  vector: number[],
  opts: { limit?: number; offset?: number; excludeMovieIds?: number[] } = {},
) {
  const distance = cosineDistance(movieEmbeddings.embedding, vector);
  const exclude = opts.excludeMovieIds ?? [];
  return db
    .select({ movie: movies, similarity: sql<number>`1 - (${distance})` })
    .from(movieEmbeddings)
    .innerJoin(movies, eq(movies.id, movieEmbeddings.movieId))
    .where(exclude.length ? notInArray(movieEmbeddings.movieId, exclude) : undefined)
    .orderBy(distance, movies.id)
    .limit(opts.limit ?? 20)
    .offset(opts.offset ?? 0);
}

export async function nearestUsers(
  db: Db,
  vector: number[],
  opts: { limit?: number; offset?: number; excludeUserId?: string } = {},
) {
  const distance = cosineDistance(userEmbeddings.embedding, vector);
  return db
    .select({
      userId: profiles.id,
      username: profiles.username,
      displayName: profiles.displayName,
      avatarUrl: profiles.avatarUrl,
      similarity: sql<number>`1 - (${distance})`,
    })
    .from(userEmbeddings)
    .innerJoin(profiles, eq(profiles.id, userEmbeddings.userId))
    .where(opts.excludeUserId ? sql`${userEmbeddings.userId} <> ${opts.excludeUserId}` : undefined)
    .orderBy(distance, profiles.id)
    .limit(opts.limit ?? 20)
    .offset(opts.offset ?? 0);
}

/** Séries mais próximas do vetor da pessoa, na versão de modelo pedida. */
export async function nearestSeries(
  db: Db,
  vector: number[],
  opts: { limit?: number; offset?: number; modelVersion: string },
) {
  const distance = cosineDistance(seriesEmbeddings.embedding, vector);
  return db
    .select({ series, similarity: sql<number>`1 - (${distance})` })
    .from(seriesEmbeddings)
    .innerJoin(series, eq(series.id, seriesEmbeddings.seriesId))
    .where(eq(seriesEmbeddings.modelVersion, opts.modelVersion))
    .orderBy(distance, series.id)
    .limit(opts.limit ?? 20)
    .offset(opts.offset ?? 0);
}

/** Vetores dos filmes informados, na versão de modelo pedida. */
export async function getMovieVectors(db: Db, movieIds: number[], modelVersion: string) {
  if (!movieIds.length) return new Map<number, number[]>();
  const rows = await db
    .select({ movieId: movieEmbeddings.movieId, embedding: movieEmbeddings.embedding })
    .from(movieEmbeddings)
    .where(and(inArray(movieEmbeddings.movieId, movieIds), eq(movieEmbeddings.modelVersion, modelVersion)));
  return new Map(rows.map((r) => [r.movieId, r.embedding]));
}

export async function upsertUserEmbedding(db: Db, userId: string, embedding: number[], modelVersion: string) {
  await db
    .insert(userEmbeddings)
    .values({ userId, embedding, modelVersion })
    .onConflictDoUpdate({
      target: userEmbeddings.userId,
      set: { embedding, modelVersion, updatedAt: new Date() },
    });
}
