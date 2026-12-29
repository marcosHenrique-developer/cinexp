import {
  enrichMovie,
  getMovie,
  saveMovieCast,
  searchLocalMovies,
  titleCredits,
  topTmdbReviews,
  TmdbError,
  tmdbPageSlice,
  upsertTmdbMovies,
  watchOffer,
  type TmdbClient,
  type TmdbMovieListItem,
  type TmdbPage,
} from '@cinex/catalog';
import { favorites, movieExternalRatings, ratings, searchSignals, type Db } from '@cinex/db';
import { Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { and, avg, count, eq, inArray } from 'drizzle-orm';
import { RecommendationService } from '../recommendations/recommendations.service';
import { toMovieDto, type ExternalRatingDto } from '../schemas';
import { DB, TMDB } from '../tokens';

@Injectable()
export class MoviesService {
  private readonly logger = new Logger(MoviesService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(TMDB) private readonly tmdb: TmdbClient | null,
    @Inject(RecommendationService) private readonly recs: RecommendationService,
  ) {}

  /** Populares da home, com as notas externas de cada filme. */
  async popular(limit: number, offset: number) {
    const rows = await this.recs.popular(limit, [], offset);
    const byMovie = await this.externalRatings(rows.map((row) => row.movie.id));
    return rows.map((row) => ({
      ...toMovieDto(row.movie),
      externalRatings: byMovie.get(row.movie.id) ?? [],
    }));
  }

  /** Em cartaz no Brasil. Grava no catálogo para o detalhe usar o id local. */
  nowPlaying(limit: number, offset: number) {
    const tmdb = this.requireTmdb();
    return this.fromTmdbList((page) => tmdb.nowPlaying(page, 'BR'), limit, offset);
  }

  /** Mais bem avaliados no TMDB, na ordem da lista. */
  topRated(limit: number, offset: number) {
    const tmdb = this.requireTmdb();
    return this.fromTmdbList((page) => tmdb.topRated(page), limit, offset);
  }

  /** Elenco e equipe. As pessoas vêm dentro de cada crédito. */
  async credits(id: number) {
    const movie = await getMovie(this.db, id);
    if (!movie) throw new NotFoundException('Filme não encontrado');
    const tmdb = this.requireTmdb();
    try {
      const raw = await tmdb.movieCredits(movie.tmdbId);
      try {
        await saveMovieCast(this.db, movie.id, raw.cast ?? []);
      } catch (err) {
        this.logger.warn(`Não gravei o elenco de tmdb=${movie.tmdbId}: ${(err as Error).message}`);
      }
      return titleCredits(raw);
    } catch (err) {
      if (err instanceof TmdbError && err.status === 404) throw new NotFoundException('Créditos não encontrados');
      throw err;
    }
  }

  /**
   * Busca local; com poucos resultados, pergunta ao TMDB e guarda.
   * `films` é o que bateu com o texto. `suggestions` são filmes do mesmo clima.
   * `intent = date` (tela de assistir com o par) ainda reordena as sugestões
   * pelo gosto intermediário do casal e guarda a busca pro próximo treino.
   */
  async search(q: string, limit: number, userId: string | null, intent?: 'date', offset = 0) {
    let found = await searchLocalMovies(this.db, q, limit, offset);
    if (offset === 0 && found.length < Math.min(limit, 5) && this.tmdb) {
      try {
        const page = await this.tmdb.search(q);
        await upsertTmdbMovies(this.db, page.results);
        found = await searchLocalMovies(this.db, q, limit, offset);
      } catch (err) {
        this.logger.warn(`Falha ao buscar no TMDB; devolvendo só resultados locais: ${(err as Error).message}`);
      }
    }
    const films = found.map(toMovieDto);
    const similar = await this.recs.searchSuggestions(
      films.map((film) => film.id),
      films.map((film) => film.genres.map((genre) => genre.key)),
      limit,
      userId,
      intent,
    );
    if (intent === 'date' && userId && offset === 0 && films.length) {
      await this.rememberDateSearch(userId, films.slice(0, 3).map((film) => film.id));
    }
    const suggestions = similar.map((row) => toMovieDto(row.movie));
    const byMovie = await this.externalRatings([...films, ...suggestions].map((film) => film.id));
    const withRatings = (film: (typeof films)[number]) => ({
      ...film,
      externalRatings: byMovie.get(film.id) ?? [],
    });
    return { films: films.map(withRatings), suggestions: suggestions.map(withRatings) };
  }

  async details(id: number, userId: string | null) {
    let movie = await getMovie(this.db, id);
    if (!movie) throw new NotFoundException('Filme não encontrado');

    // Filme que veio só do MovieLens (sem sinopse/pôster): completa com o TMDB na primeira visita.
    if (!movie.syncedAt && this.tmdb) {
      try {
        movie = (await enrichMovie(this.db, this.tmdb, movie)) ?? movie;
      } catch (err) {
        this.logger.warn(`Não foi possível enriquecer tmdb=${movie.tmdbId}: ${(err as Error).message}`);
      }
    }

    const [external, [community], [favCount], me, spotlight] = await Promise.all([
      this.db.select().from(movieExternalRatings).where(eq(movieExternalRatings.movieId, movie.id)),
      this.db.select({ avg: avg(ratings.score), n: count() }).from(ratings).where(eq(ratings.movieId, movie.id)),
      this.db.select({ n: count() }).from(favorites).where(eq(favorites.movieId, movie.id)),
      userId ? this.userState(userId, movie.id) : Promise.resolve(null),
      this.tmdbSpotlight(movie.tmdbId),
    ]);

    return {
      ...toMovieDto(movie),
      externalRatings: external.map((e) => ({ source: e.source, score: roundRatingScore(e.score), votes: e.votes })),
      tmdbReviews: spotlight.tmdbReviews,
      watch: spotlight.watch,
      community: {
        averageScore: community?.avg ? Number(community.avg) : null,
        ratingsCount: community?.n ?? 0,
        favoritesCount: favCount?.n ?? 0,
      },
      me,
    };
  }

  /** Três resenhas mais bem avaliadas e onde assistir. Falha do TMDB não derruba o detalhe. */
  private async tmdbSpotlight(tmdbId: number) {
    const empty = { tmdbReviews: [], watch: null };
    if (!this.tmdb) return empty;
    try {
      const [reviews, providers] = await Promise.all([
        this.tmdb.movieReviews(tmdbId),
        this.tmdb.movieWatchProviders(tmdbId),
      ]);
      return { tmdbReviews: topTmdbReviews(reviews.results), watch: watchOffer(providers) };
    } catch (err) {
      this.logger.warn(`TMDB sem resenha ou onde assistir para tmdb=${tmdbId}: ${(err as Error).message}`);
      return empty;
    }
  }

  private requireTmdb() {
    if (!this.tmdb) throw new ServiceUnavailableException('TMDB não configurado');
    return this.tmdb;
  }

  private async fromTmdbList(
    load: (page: number) => Promise<TmdbPage<TmdbMovieListItem>>,
    limit: number,
    offset: number,
  ) {
    const items = await tmdbPageSlice(load, limit, offset);
    const saved = await upsertTmdbMovies(this.db, items);
    const byTmdb = new Map(saved.map((movie) => [movie.tmdbId, movie]));
    const ordered = items.flatMap((item) => {
      const movie = byTmdb.get(item.id);
      return movie ? [movie] : [];
    });
    const ratingsByMovie = await this.externalRatings(ordered.map((movie) => movie.id));
    return ordered.map((movie) => ({
      ...toMovieDto(movie),
      externalRatings: ratingsByMovie.get(movie.id) ?? [],
    }));
  }

  private async externalRatings(movieIds: number[]) {
    const byMovie = new Map<number, ExternalRatingDto[]>();
    if (!movieIds.length) return byMovie;
    const rows = await this.db
      .select({
        movieId: movieExternalRatings.movieId,
        source: movieExternalRatings.source,
        score: movieExternalRatings.score,
        votes: movieExternalRatings.votes,
      })
      .from(movieExternalRatings)
      .where(inArray(movieExternalRatings.movieId, movieIds));
    for (const row of rows) {
      const list = byMovie.get(row.movieId) ?? [];
      list.push({ source: row.source, score: roundRatingScore(row.score), votes: row.votes });
      byMovie.set(row.movieId, list);
    }
    return byMovie;
  }

  private async userState(userId: string, movieId: number) {
    const [fav, rating] = await Promise.all([
      this.db.select().from(favorites).where(and(eq(favorites.userId, userId), eq(favorites.movieId, movieId))),
      this.db.select().from(ratings).where(and(eq(ratings.userId, userId), eq(ratings.movieId, movieId))),
    ]);
    return { favorite: fav.length > 0, score: rating[0]?.score ?? null };
  }

  private async rememberDateSearch(userId: string, movieIds: number[]) {
    await this.db
      .insert(searchSignals)
      .values(movieIds.map((movieId) => ({ userId, movieId, context: 'date' as const })))
      .onConflictDoNothing({ target: [searchSignals.userId, searchSignals.movieId, searchSignals.context] });
  }
}

/** Nota externa na escala 0–10, com uma casa. O banco guarda a precisão crua. */
function roundRatingScore(score: number) {
  return Math.round(score * 10) / 10;
}
