import { movieExternalRatings, movies, type Db, type Movie, type NewMovie } from '@cinex/db';
import { genresFromTmdbIds } from '@cinex/ml';
import { eq, sql } from 'drizzle-orm';
import type { TmdbClient, TmdbMovieDetails, TmdbMovieListItem } from './tmdb';

/** Converte um filme do TMDB (lista ou detalhes) pro formato da tabela `movies`. */
export function fromTmdb(m: TmdbMovieListItem | TmdbMovieDetails): NewMovie {
  const genreIds = 'genres' in m && m.genres ? m.genres.map((g) => g.id) : ((m as TmdbMovieListItem).genre_ids ?? []);
  const year = m.release_date ? Number(m.release_date.slice(0, 4)) : null;
  const details = 'imdb_id' in m || 'runtime' in m ? (m as TmdbMovieDetails) : null;
  return {
    tmdbId: m.id,
    title: m.title,
    originalTitle: m.original_title ?? null,
    overview: m.overview || null,
    releaseDate: m.release_date || null,
    releaseYear: year && Number.isFinite(year) ? year : null,
    genres: genresFromTmdbIds(genreIds),
    originalLanguage: m.original_language ?? null,
    posterPath: m.poster_path ?? null,
    backdropPath: m.backdrop_path ?? null,
    popularity: m.popularity ?? null,
    ...(details
      ? { imdbId: details.imdb_id || null, runtime: details.runtime ?? null, syncedAt: new Date() }
      : {}),
  };
}

/**
 * Insere ou atualiza filmes vindos do TMDB (pelo tmdbId) e grava a nota do TMDB.
 * Nunca sobrescreve `movielensId`, e só mexe em imdbId/runtime/syncedAt se vierem dos detalhes.
 */
export async function upsertTmdbMovies(db: Db, items: (TmdbMovieListItem | TmdbMovieDetails)[]): Promise<Movie[]> {
  const saved: Movie[] = [];
  for (const item of items) {
    const values = fromTmdb(item);
    const { tmdbId: _ignored, ...update } = values;
    let row: Movie | undefined;
    try {
      [row] = await db.insert(movies).values(values).onConflictDoUpdate({ target: movies.tmdbId, set: update }).returning();
    } catch (err) {
      // Raro: dois filmes do TMDB apontando pro mesmo imdb_id. Salva sem o imdbId.
      if (!values.imdbId) throw err;
      const { imdbId: _drop, ...rest } = update;
      [row] = await db
        .insert(movies)
        .values({ ...values, imdbId: null })
        .onConflictDoUpdate({ target: movies.tmdbId, set: rest })
        .returning();
    }
    if (!row) continue;
    saved.push(row);

    if (item.vote_count && item.vote_average !== undefined) {
      await db
        .insert(movieExternalRatings)
        .values({ movieId: row.id, source: 'tmdb', score: item.vote_average, votes: item.vote_count })
        .onConflictDoUpdate({
          target: [movieExternalRatings.movieId, movieExternalRatings.source],
          set: { score: item.vote_average, votes: item.vote_count, updatedAt: new Date() },
        });
    }
  }
  return saved;
}

/** Busca detalhes no TMDB e completa o filme (usado em stubs do MovieLens e no sync). */
export async function enrichMovie(db: Db, tmdb: TmdbClient, movie: Pick<Movie, 'tmdbId'>): Promise<Movie | undefined> {
  const details = await tmdb.details(movie.tmdbId);
  const [row] = await upsertTmdbMovies(db, [details]);
  return row;
}

/** Busca por título no banco local (trigram: tolera erro de digitação). */
export async function searchLocalMovies(db: Db, query: string, limit = 20, offset = 0) {
  return db
    .select()
    .from(movies)
    .where(sql`${movies.title} ILIKE ${'%' + query + '%'} OR ${movies.title} % ${query}`)
    .orderBy(sql`similarity(${movies.title}, ${query}) DESC`, sql`${movies.popularity} DESC NULLS LAST`, movies.id)
    .limit(limit)
    .offset(offset);
}

export async function getMovie(db: Db, id: number) {
  return db.query.movies.findFirst({ where: eq(movies.id, id) });
}
