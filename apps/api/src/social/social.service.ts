import { enrichMovie, type TmdbClient } from '@cinex/catalog';
import { comments, follows, movies, profiles, ratings, watchlist, type Db, type Movie } from '@cinex/db';
import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, count, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { SuggestionsService } from '../suggestions/suggestions.service';
import { toMovieDto } from '../schemas';
import { DB, TMDB } from '../tokens';

/** Mural, seguir, comentários e watchlist. */
@Injectable()
export class SocialService {
  private readonly logger = new Logger(SocialService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(TMDB) private readonly tmdb: TmdbClient | null,
    @Inject(SuggestionsService) private readonly suggestions: SuggestionsService,
  ) {}

  async wall(username: string, viewerId: string | null, page: { limit: number; offset: number }) {
    const profile = await this.byUsername(username);
    const [counts, followedByMe, favoriteMovies, latestRatings, latestComments] = await Promise.all([
      this.counts(profile.id),
      this.followedBy(viewerId, profile.id),
      this.favoriteMovies(profile.favoriteMovieIds),
      this.latestRatings(profile.id, page),
      this.latestComments(profile.id, page),
    ]);
    return {
      id: profile.id,
      username: profile.username ?? username,
      displayName: profile.displayName,
      avatarUrl: profile.avatarUrl,
      followedByMe,
      counts,
      favoriteMovies,
      latestRatings,
      latestComments,
    };
  }

  async follow(userId: string, username: string) {
    const target = await this.followTarget(userId, username);
    await this.db.insert(follows).values({ followerId: userId, followingId: target.id }).onConflictDoNothing();
  }

  async unfollow(userId: string, username: string) {
    const target = await this.followTarget(userId, username);
    await this.db.delete(follows).where(and(eq(follows.followerId, userId), eq(follows.followingId, target.id)));
  }

  async listComments(movieId: number, page: { limit: number; offset: number }) {
    const rows = await this.db
      .select({
        id: comments.id,
        body: comments.body,
        createdAt: comments.createdAt,
        user: {
          id: profiles.id,
          username: profiles.username,
          displayName: profiles.displayName,
          avatarUrl: profiles.avatarUrl,
        },
      })
      .from(comments)
      .innerJoin(profiles, eq(profiles.id, comments.userId))
      .where(eq(comments.movieId, movieId))
      .orderBy(desc(comments.createdAt), desc(comments.id))
      .limit(page.limit)
      .offset(page.offset);
    return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
  }

  async addComment(userId: string, movieId: number, body: string) {
    await this.assertMovie(movieId);
    const [row] = await this.db.insert(comments).values({ userId, movieId, body }).returning();
    const user = await this.db.query.profiles.findFirst({
      where: eq(profiles.id, userId),
      columns: { id: true, username: true, displayName: true, avatarUrl: true },
    });
    return {
      id: row!.id,
      body: row!.body,
      createdAt: row!.createdAt.toISOString(),
      user: {
        id: user?.id ?? userId,
        username: user?.username ?? null,
        displayName: user?.displayName ?? null,
        avatarUrl: user?.avatarUrl ?? null,
      },
    };
  }

  async deleteComment(userId: string, commentId: string) {
    const [row] = await this.db
      .delete(comments)
      .where(and(eq(comments.id, commentId), eq(comments.userId, userId)))
      .returning({ id: comments.id });
    if (!row) throw new NotFoundException('Comentário não encontrado');
  }

  async watchlist(userId: string, page: { limit: number; offset: number }) {
    return this.listByWatched(userId, false, page);
  }

  async watched(userId: string, page: { limit: number; offset: number }) {
    return this.listByWatched(userId, true, page);
  }

  async addToWatchlist(userId: string, movieId: number): Promise<void> {
    await this.assertMovie(movieId);
    await this.db
      .insert(watchlist)
      .values({ userId, movieId, watchedAt: null })
      .onConflictDoUpdate({
        target: [watchlist.userId, watchlist.movieId],
        set: { watchedAt: null },
      });
    await this.suggestions.noteEngagement(userId, movieId).catch((err: unknown) => {
      this.logger.warn(`Sugestão após watchlist não gerada: ${(err as Error).message}`);
    });
  }

  /** Marca como assistido. Se estava em "quero ver", sai de lá e fica na lista de assistidos. */
  async markWatched(userId: string, movieId: number): Promise<void> {
    await this.assertMovie(movieId);
    const now = new Date();
    await this.db
      .insert(watchlist)
      .values({ userId, movieId, watchedAt: now })
      .onConflictDoUpdate({
        target: [watchlist.userId, watchlist.movieId],
        set: { watchedAt: now },
      });
  }

  private async listByWatched(userId: string, watched: boolean, page: { limit: number; offset: number }) {
    const rows = await this.db
      .select({ movie: movies })
      .from(watchlist)
      .innerJoin(movies, eq(movies.id, watchlist.movieId))
      .where(and(eq(watchlist.userId, userId), watched ? isNotNull(watchlist.watchedAt) : isNull(watchlist.watchedAt)))
      .orderBy(watched ? desc(watchlist.watchedAt) : desc(watchlist.createdAt), desc(watchlist.movieId))
      .limit(page.limit)
      .offset(page.offset);
    return rows.map((row) => toMovieDto(row.movie));
  }

  async removeFromWatchlist(userId: string, movieId: number) {
    await this.db.delete(watchlist).where(and(eq(watchlist.userId, userId), eq(watchlist.movieId, movieId)));
  }

  private async byUsername(username: string) {
    const profile = await this.db.query.profiles.findFirst({ where: eq(profiles.username, username) });
    if (!profile) throw new NotFoundException('Usuário não encontrado');
    return profile;
  }

  /** 400 se for a própria pessoa; 404 se o username não existe. */
  private async followTarget(userId: string, username: string) {
    const profile = await this.byUsername(username);
    if (profile.id === userId) throw new BadRequestException('Você não pode seguir a si mesmo');
    return profile;
  }

  private async followedBy(viewerId: string | null, userId: string) {
    if (!viewerId) return false;
    const row = await this.db.query.follows.findFirst({
      where: and(eq(follows.followerId, viewerId), eq(follows.followingId, userId)),
    });
    return row != null;
  }

  private async counts(userId: string) {
    const [ratingsRow, commentsRow, followersRow, followingRow] = await Promise.all([
      this.db.select({ n: count() }).from(ratings).where(eq(ratings.userId, userId)),
      this.db.select({ n: count() }).from(comments).where(eq(comments.userId, userId)),
      this.db.select({ n: count() }).from(follows).where(eq(follows.followingId, userId)),
      this.db.select({ n: count() }).from(follows).where(eq(follows.followerId, userId)),
    ]);
    return {
      ratings: Number(ratingsRow[0]?.n ?? 0),
      comments: Number(commentsRow[0]?.n ?? 0),
      followers: Number(followersRow[0]?.n ?? 0),
      following: Number(followingRow[0]?.n ?? 0),
    };
  }

  /** Ordem de `favoriteMovieIds`; ids que não existem no catálogo somem. */
  private async favoriteMovies(ids: number[]) {
    if (!ids.length) return [];
    const rows = await this.db.select().from(movies).where(inArray(movies.id, ids));
    const byId = new Map(rows.map((movie) => [movie.id, movie]));
    const ordered = ids.flatMap((id) => {
      const movie = byId.get(id);
      return movie ? [movie] : [];
    });
    return Promise.all(ordered.map((movie) => this.movieDto(movie)));
  }

  private async latestRatings(userId: string, page: { limit: number; offset: number }) {
    const rows = await this.db
      .select({ movie: movies, score: ratings.score, updatedAt: ratings.updatedAt })
      .from(ratings)
      .innerJoin(movies, eq(movies.id, ratings.movieId))
      .where(eq(ratings.userId, userId))
      .orderBy(desc(ratings.updatedAt), desc(ratings.movieId))
      .limit(page.limit)
      .offset(page.offset);
    return Promise.all(
      rows.map(async (row) => ({
        movie: await this.movieDto(row.movie),
        score: row.score,
        updatedAt: row.updatedAt.toISOString(),
      })),
    );
  }

  private async latestComments(userId: string, page: { limit: number; offset: number }) {
    const rows = await this.db
      .select({ id: comments.id, body: comments.body, createdAt: comments.createdAt, movie: movies })
      .from(comments)
      .innerJoin(movies, eq(movies.id, comments.movieId))
      .where(eq(comments.userId, userId))
      .orderBy(desc(comments.createdAt), desc(comments.id))
      .limit(page.limit)
      .offset(page.offset);
    return Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        body: row.body,
        createdAt: row.createdAt.toISOString(),
        movie: await this.movieDto(row.movie),
      })),
    );
  }

  private async movieDto(movie: Movie) {
    return toMovieDto(await this.maybeEnrich(movie));
  }

  /** Stub do MovieLens (`syncedAt` nulo): completa com o TMDB. Falha do TMDB não derruba o mural. */
  private async maybeEnrich(movie: Movie) {
    if (movie.syncedAt || !this.tmdb) return movie;
    try {
      return (await enrichMovie(this.db, this.tmdb, movie)) ?? movie;
    } catch (err) {
      this.logger.warn(`Não foi possível enriquecer tmdb=${movie.tmdbId}: ${(err as Error).message}`);
      return movie;
    }
  }

  private async assertMovie(id: number) {
    const found = await this.db.query.movies.findFirst({ where: eq(movies.id, id), columns: { id: true } });
    if (!found) throw new NotFoundException('Filme não encontrado');
  }
}
