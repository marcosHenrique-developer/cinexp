import { enrichMovie, getMovie, type TmdbClient } from '@cinex/catalog';
import { favorites, movieSuggestions, movies, profiles, ratings, watchlist, type Db } from '@cinex/db';
import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray, or, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { RecommendationService } from '../recommendations/recommendations.service';
import { toMovieDto, type MovieDto, type SuggestionDto, type SuggestionInboxDto } from '../schemas';
import { DB, TMDB } from '../tokens';

/** Vizinhos a mais do que o limite, pra ainda encher a lista depois dos filtros. */
const IDEAS_POOL = 50;
const NEXT_SIMILAR = 8;

const fromProfile = alias(profiles, 'suggestion_from');
const toProfile = alias(profiles, 'suggestion_to');

type SuggestionRow = typeof movieSuggestions.$inferSelect;

/**
 * Sugestões de filme entre duas pessoas.
 *
 * `friend` + `sent`: a pessoa escolheu e enviou.
 * `system` + `draft`: depois que ela avaliou ou guardou o que recebeu, o Cinex
 * propõe o próximo filme pra ela reenviar ao amigo.
 */
@Injectable()
export class SuggestionsService {
  private readonly logger = new Logger(SuggestionsService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(TMDB) private readonly tmdb: TmdbClient | null,
    @Inject(RecommendationService) private readonly recs: RecommendationService,
  ) {}

  /** Manda um filme para o username. 404 se a pessoa ou o filme não existem; 400 se for para si. */
  async send(fromUserId: string, toUsername: string, movieId: number): Promise<SuggestionDto> {
    const to = await this.profileByUsername(toUsername);
    if (to.id === fromUserId) throw new BadRequestException('Você não pode sugerir um filme para si mesmo');

    let movie = await getMovie(this.db, movieId);
    if (!movie) throw new NotFoundException('Filme não encontrado');

    // Stub do MovieLens: completa com o TMDB antes de devolver, mas o envio segue mesmo se falhar.
    if (!movie.syncedAt && this.tmdb) {
      try {
        movie = (await enrichMovie(this.db, this.tmdb, movie)) ?? movie;
      } catch (err) {
        this.logger.warn(`Não foi possível enriquecer tmdb=${movie.tmdbId}: ${(err as Error).message}`);
      }
    }

    const [row] = await this.db
      .insert(movieSuggestions)
      .values({
        fromUserId,
        toUserId: to.id,
        movieId: movie.id,
        origin: 'friend',
        status: 'sent',
      })
      .returning({ id: movieSuggestions.id });
    return this.one(row!.id);
  }

  /**
   * Filmes que o remetente pode mandar, a partir do que ele curtiu (nota >= 4 ou favorito).
   * Sai o que o destino já avaliou, favoritou ou já recebeu (status sent, de qualquer pessoa).
   * Sem curtida, cai nos populares.
   */
  async ideas(fromUserId: string, toUsername: string, page: { limit: number; offset: number }): Promise<MovieDto[]> {
    const target = await this.profileByUsername(toUsername);
    const exclude = await this.blockedForRecipient(target.id);
    const [seed] = await this.recs.likedMovieIds(fromUserId, 1);
    if (!seed) {
      const rows = await this.recs.popular(page.limit, exclude, page.offset);
      return rows.map((row) => toMovieDto(row.movie));
    }

    const excluded = new Set(exclude);
    const pool = await this.recs.similarMovies(seed, IDEAS_POOL);
    return pool
      .filter((row) => row.movie.id !== seed && !excluded.has(row.movie.id))
      .slice(page.offset, page.offset + page.limit)
      .map((row) => toMovieDto(row.movie));
  }

  /** Recebidas (enviadas para mim) e rascunhos do Cinex que ainda não reenviei. */
  async inbox(userId: string, page: { limit: number; offset: number }): Promise<SuggestionInboxDto> {
    const [received, drafts] = await Promise.all([
      this.list(and(eq(movieSuggestions.status, 'sent'), eq(movieSuggestions.toUserId, userId)), page.limit, page.offset),
      this.list(
        and(
          eq(movieSuggestions.origin, 'system'),
          eq(movieSuggestions.status, 'draft'),
          eq(movieSuggestions.fromUserId, userId),
        ),
        page.limit,
        page.offset,
      ),
    ]);
    return { received, drafts };
  }

  /** Publica um rascunho do Cinex. Só o autor, com origin system e status draft. */
  async forward(userId: string, suggestionId: string): Promise<SuggestionDto> {
    const row = await this.db.query.movieSuggestions.findFirst({
      where: eq(movieSuggestions.id, suggestionId),
    });
    if (!row || row.origin !== 'system' || row.status !== 'draft' || row.fromUserId !== userId) {
      throw new NotFoundException('Sugestão não encontrada');
    }
    await this.db.update(movieSuggestions).set({ status: 'sent' }).where(eq(movieSuggestions.id, row.id));
    return this.one(row.id);
  }

  /**
   * Chamado quando a pessoa avalia um filme ou coloca na watchlist.
   * Se um amigo tinha enviado esse filme, propõe o próximo como rascunho de volta.
   * Não lança erro quando não há o que fazer.
   */
  async noteEngagement(userId: string, movieId: number): Promise<void> {
    const received = await this.db
      .select()
      .from(movieSuggestions)
      .where(
        and(
          eq(movieSuggestions.toUserId, userId),
          eq(movieSuggestions.movieId, movieId),
          eq(movieSuggestions.status, 'sent'),
        ),
      )
      .orderBy(desc(movieSuggestions.createdAt));
    if (!received.length) return;

    // Um amigo pode ter mandado o mesmo filme mais de uma vez: um rascunho por amigo.
    const byFriend = new Map<string, { parent: SuggestionRow; ids: string[] }>();
    for (const row of received) {
      const group = byFriend.get(row.fromUserId);
      if (group) group.ids.push(row.id);
      else byFriend.set(row.fromUserId, { parent: row, ids: [row.id] });
    }

    const allIds = [...byFriend.values()].flatMap((group) => group.ids);
    const children = await this.db
      .select({ parentId: movieSuggestions.parentId })
      .from(movieSuggestions)
      .where(inArray(movieSuggestions.parentId, allIds));
    const withChild = new Set(children.flatMap((row) => (row.parentId ? [row.parentId] : [])));
    const open = [...byFriend.values()].filter((group) => group.ids.every((id) => !withChild.has(id)));
    if (!open.length) return;

    const similar = await this.recs.similarMovies(movieId, NEXT_SIMILAR);
    if (!similar.length) return;

    const [mine, between] = await Promise.all([
      this.consumedMovieIds(userId),
      this.suggestedBetween(
        userId,
        open.map((group) => group.parent.fromUserId),
      ),
    ]);

    for (const group of open) {
      const blocked = between.get(group.parent.fromUserId) ?? new Set<number>();
      const pick = similar.find(
        (row) => row.movie.id !== movieId && !mine.has(row.movie.id) && !blocked.has(row.movie.id),
      );
      if (!pick) continue;
      await this.db.insert(movieSuggestions).values({
        fromUserId: userId,
        toUserId: group.parent.fromUserId,
        movieId: pick.movie.id,
        origin: 'system',
        status: 'draft',
        parentId: group.parent.id,
      });
    }
  }

  private async profileByUsername(username: string) {
    const profile = await this.db.query.profiles.findFirst({ where: eq(profiles.username, username) });
    if (!profile) throw new NotFoundException('Usuário não encontrado');
    return profile;
  }

  /** O que o destino já viu ou já recebeu, e portanto não vale sugerir de novo. */
  private async blockedForRecipient(userId: string) {
    const [rated, favs, sent] = await Promise.all([
      this.db.select({ movieId: ratings.movieId }).from(ratings).where(eq(ratings.userId, userId)),
      this.db.select({ movieId: favorites.movieId }).from(favorites).where(eq(favorites.userId, userId)),
      this.db
        .select({ movieId: movieSuggestions.movieId })
        .from(movieSuggestions)
        .where(and(eq(movieSuggestions.toUserId, userId), eq(movieSuggestions.status, 'sent'))),
    ]);
    return [...new Set([...rated, ...favs, ...sent].map((row) => row.movieId))];
  }

  /** Filmes que a pessoa já avaliou, favoritou ou guardou na watchlist. */
  private async consumedMovieIds(userId: string) {
    const [rated, favs, saved] = await Promise.all([
      this.db.select({ movieId: ratings.movieId }).from(ratings).where(eq(ratings.userId, userId)),
      this.db.select({ movieId: favorites.movieId }).from(favorites).where(eq(favorites.userId, userId)),
      this.db.select({ movieId: watchlist.movieId }).from(watchlist).where(eq(watchlist.userId, userId)),
    ]);
    return new Set([...rated, ...favs, ...saved].map((row) => row.movieId));
  }

  /** Filmes que já circularam entre o par, em qualquer sentido e status. */
  private async suggestedBetween(userId: string, friendIds: string[]) {
    const map = new Map<string, Set<number>>(friendIds.map((id) => [id, new Set()]));
    if (!friendIds.length) return map;
    const rows = await this.db
      .select({
        fromUserId: movieSuggestions.fromUserId,
        toUserId: movieSuggestions.toUserId,
        movieId: movieSuggestions.movieId,
      })
      .from(movieSuggestions)
      .where(
        or(
          and(eq(movieSuggestions.fromUserId, userId), inArray(movieSuggestions.toUserId, friendIds)),
          and(eq(movieSuggestions.toUserId, userId), inArray(movieSuggestions.fromUserId, friendIds)),
        ),
      );
    for (const row of rows) {
      const friendId = row.fromUserId === userId ? row.toUserId : row.fromUserId;
      map.get(friendId)?.add(row.movieId);
    }
    return map;
  }

  private async one(id: string): Promise<SuggestionDto> {
    const [dto] = await this.list(eq(movieSuggestions.id, id), 1);
    if (!dto) throw new NotFoundException('Sugestão não encontrada');
    return dto;
  }

  private async list(where: SQL | undefined, limit: number, offset = 0): Promise<SuggestionDto[]> {
    const rows = await this.db
      .select({
        id: movieSuggestions.id,
        origin: movieSuggestions.origin,
        status: movieSuggestions.status,
        createdAt: movieSuggestions.createdAt,
        parentId: movieSuggestions.parentId,
        movie: movies,
        from: {
          id: fromProfile.id,
          username: fromProfile.username,
          displayName: fromProfile.displayName,
          avatarUrl: fromProfile.avatarUrl,
        },
        to: {
          id: toProfile.id,
          username: toProfile.username,
          displayName: toProfile.displayName,
          avatarUrl: toProfile.avatarUrl,
        },
      })
      .from(movieSuggestions)
      .innerJoin(movies, eq(movies.id, movieSuggestions.movieId))
      .innerJoin(fromProfile, eq(fromProfile.id, movieSuggestions.fromUserId))
      .innerJoin(toProfile, eq(toProfile.id, movieSuggestions.toUserId))
      .where(where)
      .orderBy(desc(movieSuggestions.createdAt), desc(movieSuggestions.id))
      .limit(limit)
      .offset(offset);

    return rows.map((row) => ({
      id: row.id,
      origin: row.origin,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      movie: toMovieDto(row.movie),
      from: row.from,
      to: row.to,
      parentId: row.parentId,
    }));
  }
}

