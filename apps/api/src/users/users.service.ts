import {
  couples,
  favorites,
  movies,
  profiles,
  ratings,
  type Db,
} from "@cinex/db";
import { GENRE_LABELS_PT, isGenre } from "@cinex/ml";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { authUserStillExists } from "../auth/auth-user-exists";
import type { Env } from "../env";
import {
  toMovieDto,
  type CoupleBody,
  type RatingBody,
  type TasteBody,
  type UpdateProfileBody,
} from "../schemas";
import { SuggestionsService } from "../suggestions/suggestions.service";
import { DB, ENV } from "../tokens";

/** Perfil, favoritos e notas do usuário logado. */
@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(SuggestionsService)
    private readonly suggestions: SuggestionsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async profile(userId: string) {
    const p = await this.db.query.profiles.findFirst({
      where: eq(profiles.id, userId),
    });
    if (!p) throw new NotFoundException("Perfil não encontrado");
    return this.toProfile(p);
  }

  async updateProfile(userId: string, body: UpdateProfileBody) {
    try {
      return await this.writeProfile(userId, body);
    } catch (err) {
      if (!body.username || !isUniqueViolation(err)) throw err;
      const released = await this.releaseUsernameOfDeletedAccount(
        body.username,
        userId,
      );
      if (!released)
        throw new ConflictException("Esse username já está em uso");
      try {
        return await this.writeProfile(userId, body);
      } catch (retryErr) {
        if (isUniqueViolation(retryErr))
          throw new ConflictException("Esse username já está em uso");
        throw retryErr;
      }
    }
  }

  private async writeProfile(userId: string, body: UpdateProfileBody) {
    const [row] = await this.db
      .update(profiles)
      .set({ ...body, updatedAt: new Date() })
      .where(eq(profiles.id, userId))
      .returning();
    return this.toProfile(row!);
  }

  /** Conta apagada no Supabase deixa o username preso no perfil local. Libera só com 404. */
  private async releaseUsernameOfDeletedAccount(
    username: string,
    userId: string,
  ) {
    const owner = await this.db.query.profiles.findFirst({
      where: eq(profiles.username, username),
      columns: { id: true },
    });
    if (!owner || owner.id === userId) return false;
    const alive = await authUserStillExists(
      this.env.SUPABASE_URL,
      this.env.SUPABASE_SECRET_KEY,
      owner.id,
    );
    if (alive) return false;
    await this.db
      .update(profiles)
      .set({ username: null, updatedAt: new Date() })
      .where(and(eq(profiles.id, owner.id), eq(profiles.username, username)));
    this.logger.warn(
      `Username ${username} liberado: a conta ${owner.id} não existe mais no Supabase`,
    );
    return true;
  }

  /** Troca gêneros e filmes favoritos. A boas-vindas e o perfil usam o mesmo contrato. */
  async setTaste(userId: string, body: TasteBody) {
    const genres = [...new Set(body.genres)];
    const movieIds = [...new Set(body.movieIds)];
    if (movieIds.length) {
      const found = await this.db
        .select({ id: movies.id })
        .from(movies)
        .where(inArray(movies.id, movieIds));
      if (found.length !== movieIds.length)
        throw new NotFoundException("Filme não encontrado");
    }
    const [row] = await this.db
      .update(profiles)
      .set({
        favoriteGenres: genres,
        favoriteMovieIds: movieIds,
        updatedAt: new Date(),
        ...(body.completeWelcome ? { onboardedAt: new Date() } : {}),
      })
      .where(eq(profiles.id, userId))
      .returning();
    return this.toProfile(row!);
  }

  /** Convida pelo username. Se a outra pessoa já tiver convidado você, o casal fica ativo. */
  async linkCouple(userId: string, { username }: CoupleBody) {
    const partner = await this.db.query.profiles.findFirst({
      where: eq(profiles.username, username),
    });
    if (!partner) throw new NotFoundException("Usuário não encontrado");
    if (partner.id === userId)
      throw new BadRequestException("Escolha outra pessoa para formar o casal");

    const [mine, theirs] = await Promise.all([
      this.findCouple(userId),
      this.findCouple(partner.id),
    ]);
    if (mine && otherOf(mine, userId) === partner.id)
      return this.profile(userId);
    if (mine) throw new ConflictException("Você já tem um par");
    if (theirs && otherOf(theirs, partner.id) === userId) {
      if (theirs.status === "pending") {
        await this.db
          .update(couples)
          .set({ status: "active", updatedAt: new Date() })
          .where(eq(couples.id, theirs.id));
      }
      return this.profile(userId);
    }
    if (theirs) throw new ConflictException("Essa pessoa já tem um par");

    await this.db
      .insert(couples)
      .values({ requesterId: userId, partnerId: partner.id });
    return this.profile(userId);
  }

  async acceptCouple(userId: string) {
    const [pending] = await this.db
      .select()
      .from(couples)
      .where(and(eq(couples.partnerId, userId), eq(couples.status, "pending")))
      .limit(1);
    if (!pending) throw new NotFoundException("Nenhum convite pendente");
    await this.db
      .update(couples)
      .set({ status: "active", updatedAt: new Date() })
      .where(eq(couples.id, pending.id));
    return this.profile(userId);
  }

  async unlinkCouple(userId: string) {
    await this.db
      .delete(couples)
      .where(
        or(eq(couples.requesterId, userId), eq(couples.partnerId, userId)),
      );
  }

  async favorites(userId: string, page: { limit: number; offset: number }) {
    const rows = await this.db
      .select({ movie: movies })
      .from(favorites)
      .innerJoin(movies, eq(movies.id, favorites.movieId))
      .where(eq(favorites.userId, userId))
      .orderBy(desc(favorites.createdAt), desc(favorites.movieId))
      .limit(page.limit)
      .offset(page.offset);
    return rows.map((r) => toMovieDto(r.movie));
  }

  async addFavorite(userId: string, movieId: number) {
    await this.assertMovie(movieId);
    await this.db
      .insert(favorites)
      .values({ userId, movieId })
      .onConflictDoNothing();
  }

  async removeFavorite(userId: string, movieId: number) {
    await this.db
      .delete(favorites)
      .where(and(eq(favorites.userId, userId), eq(favorites.movieId, movieId)));
  }

  async ratings(userId: string, page: { limit: number; offset: number }) {
    const rows = await this.db
      .select({ movie: movies, score: ratings.score })
      .from(ratings)
      .innerJoin(movies, eq(movies.id, ratings.movieId))
      .where(eq(ratings.userId, userId))
      .orderBy(desc(ratings.updatedAt), desc(ratings.movieId))
      .limit(page.limit)
      .offset(page.offset);
    return rows.map((r) => ({ movie: toMovieDto(r.movie), score: r.score }));
  }

  async rate(userId: string, movieId: number, { score }: RatingBody) {
    await this.assertMovie(movieId);
    await this.db
      .insert(ratings)
      .values({ userId, movieId, score })
      .onConflictDoUpdate({
        target: [ratings.userId, ratings.movieId],
        set: { score, updatedAt: new Date() },
      });
    await this.suggestions
      .noteEngagement(userId, movieId)
      .catch((err: unknown) => {
        this.logger.warn(
          `Sugestão após nota não gerada: ${(err as Error).message}`,
        );
      });
  }

  async removeRating(userId: string, movieId: number) {
    await this.db
      .delete(ratings)
      .where(and(eq(ratings.userId, userId), eq(ratings.movieId, movieId)));
  }

  private async assertMovie(id: number) {
    const found = await this.db.query.movies.findFirst({
      where: eq(movies.id, id),
      columns: { id: true },
    });
    if (!found) throw new NotFoundException("Filme não encontrado");
  }

  private async findCouple(userId: string) {
    const [row] = await this.db
      .select()
      .from(couples)
      .where(or(eq(couples.requesterId, userId), eq(couples.partnerId, userId)))
      .limit(1);
    return row ?? null;
  }

  private async toProfile(p: typeof profiles.$inferSelect) {
    const [favoriteMovies, couple] = await Promise.all([
      this.favoriteMovies(p.favoriteMovieIds),
      this.coupleDto(p.id),
    ]);
    return {
      id: p.id,
      username: p.username,
      displayName: p.displayName,
      avatarUrl: p.avatarUrl,
      favoriteGenres: p.favoriteGenres
        .filter(isGenre)
        .map((key) => ({ key, label: GENRE_LABELS_PT[key] })),
      favoriteMovies,
      needsWelcome: p.onboardedAt == null,
      couple,
      createdAt: p.createdAt.toISOString(),
    };
  }

  private async favoriteMovies(ids: number[]) {
    if (!ids.length) return [];
    const rows = await this.db
      .select()
      .from(movies)
      .where(inArray(movies.id, ids));
    const byId = new Map(rows.map((movie) => [movie.id, movie]));
    return ids.flatMap((id) => {
      const movie = byId.get(id);
      return movie ? [toMovieDto(movie)] : [];
    });
  }

  private async coupleDto(userId: string) {
    const row = await this.findCouple(userId);
    if (!row) return null;
    const partner = await this.db.query.profiles.findFirst({
      where: eq(profiles.id, otherOf(row, userId)),
    });
    if (!partner) return null;
    return {
      status: row.status,
      requestedByMe: row.requesterId === userId,
      partner: {
        id: partner.id,
        username: partner.username,
        displayName: partner.displayName,
        avatarUrl: partner.avatarUrl,
      },
    };
  }
}

type CoupleRow = typeof couples.$inferSelect;

function otherOf(row: CoupleRow, userId: string) {
  return row.requesterId === userId ? row.partnerId : row.requesterId;
}

function isUniqueViolation(err: unknown) {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}
