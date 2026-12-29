import { series, type Db, type NewSeries, type SeriesRow } from '@cinex/db';
import { genresFromTmdbTvIds } from '@cinex/ml';
import type { TmdbSeriesListItem } from './tmdb';

/** Converte um item de lista do TMDB para a tabela `series`. */
export function fromTmdbSeries(item: TmdbSeriesListItem): NewSeries {
  const year = item.first_air_date ? Number(item.first_air_date.slice(0, 4)) : null;
  return {
    tmdbId: item.id,
    name: item.name?.trim() || 'Série',
    originalName: item.original_name ?? null,
    overview: item.overview || null,
    firstAirDate: item.first_air_date || null,
    year: year && Number.isFinite(year) ? year : null,
    genres: genresFromTmdbTvIds(item.genre_ids ?? []),
    posterPath: item.poster_path ?? null,
    backdropPath: item.backdrop_path ?? null,
    popularity: item.popularity ?? null,
    voteAverage: item.vote_average ?? null,
    voteCount: item.vote_count ?? null,
    syncedAt: new Date(),
  };
}

export async function upsertTmdbSeries(db: Db, items: TmdbSeriesListItem[]): Promise<SeriesRow[]> {
  const saved: SeriesRow[] = [];
  for (const item of items) {
    const values = fromTmdbSeries(item);
    const { tmdbId: _ignored, ...update } = values;
    const [row] = await db.insert(series).values(values).onConflictDoUpdate({ target: series.tmdbId, set: update }).returning();
    if (row) saved.push(row);
  }
  return saved;
}
