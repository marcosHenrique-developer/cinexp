import {
  TmdbError,
  titleCredits,
  tmdbImageUrl,
  tmdbPageSlice,
  topTmdbReviews,
  upsertTmdbSeries,
  watchOffer,
  type TmdbClient,
  type TmdbEpisode,
  type TmdbSeason,
  type TmdbSeries,
  type TmdbSeriesListItem,
  type WatchOfferView,
} from "@cinex/catalog";
import { nearestSeries, type Db, type SeriesRow } from "@cinex/db";
import { GENRE_LABELS_PT, genresFromTmdbTvIds, isGenre } from "@cinex/ml";
import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { RecommendationService } from "../recommendations/recommendations.service";
import { DB, TMDB } from "../tokens";

export type SeriesListKind =
  | "airing-today"
  | "on-the-air"
  | "popular"
  | "top-rated";

const REGION = "BR";

@Injectable()
export class SeriesService {
  private readonly logger = new Logger(SeriesService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(TMDB) private readonly tmdb: TmdbClient | null,
    @Inject(RecommendationService) private readonly recs: RecommendationService,
  ) {}

  async list(kind: SeriesListKind, limit: number, offset: number) {
    const tmdb = this.client();
    const load = {
      "airing-today": (page: number) => tmdb.seriesAiringToday(page),
      "on-the-air": (page: number) => tmdb.seriesOnTheAir(page),
      popular: (page: number) => tmdb.seriesPopular(page),
      "top-rated": (page: number) => tmdb.seriesTopRated(page),
    }[kind];
    const items = await tmdbPageSlice(load, limit, offset);
    await this.remember(items);
    return items.map(toSeriesCard);
  }

  /**
   * Séries perto do gosto da pessoa. O vetor sai do mesmo modelo dos filmes,
   * pelo gênero, ano e nota. Sem treino publicado com séries, cai na lista popular.
   */
  async recommended(userId: string | null, limit: number, offset: number) {
    if (userId) {
      const taste = await this.recs.userVector(userId);
      if (taste) {
        const rows = await nearestSeries(this.db, taste.vector, {
          limit,
          offset,
          modelVersion: taste.modelVersion,
        });
        if (rows.length) {
          return {
            source: "model" as const,
            modelVersion: taste.modelVersion,
            items: rows.map((row) => ({
              series: cardFromRow(row.series),
              score: Number(row.similarity),
            })),
          };
        }
      }
    }
    const items = await this.list("popular", limit, offset);
    return {
      source: "popular" as const,
      modelVersion: null,
      items: items.map((item) => ({
        series: item,
        score: item.popularity ?? 0,
      })),
    };
  }

  async credits(tmdbId: number) {
    const tmdb = this.client();
    try {
      return titleCredits(await tmdb.seriesCredits(tmdbId));
    } catch (err) {
      throw asHttp(err, "Série não encontrada");
    }
  }

  async details(tmdbId: number) {
    const tmdb = this.client();
    try {
      const [series, reviews, providers] = await Promise.all([
        tmdb.series(tmdbId),
        tmdb.seriesReviews(tmdbId),
        tmdb.seriesWatchProviders(tmdbId),
      ]);
      return toSeries(
        series,
        topTmdbReviews(reviews.results),
        watchOffer(providers, REGION),
      );
    } catch (err) {
      throw asHttp(err, "Série não encontrada");
    }
  }

  async season(tmdbId: number, seasonNumber: number) {
    const tmdb = this.client();
    try {
      const [season, providers] = await Promise.all([
        tmdb.season(tmdbId, seasonNumber),
        tmdb.seriesWatchProviders(tmdbId),
      ]);
      return toSeason(tmdbId, season, watchOffer(providers, REGION));
    } catch (err) {
      throw asHttp(err, "Temporada não encontrada");
    }
  }

  private client() {
    if (!this.tmdb)
      throw new ServiceUnavailableException("TMDB não configurado");
    return this.tmdb;
  }

  private async remember(items: TmdbSeriesListItem[]) {
    if (!items.length) return;
    try {
      await upsertTmdbSeries(this.db, items);
    } catch (err) {
      this.logger.warn(
        `Não gravei as séries no catálogo: ${(err as Error).message}`,
      );
    }
  }
}

function asHttp(err: unknown, notFound: string): never {
  if (err instanceof TmdbError && err.status === 404)
    throw new NotFoundException(notFound);
  throw err;
}

function toSeries(
  series: TmdbSeries,
  tmdbReviews: ReturnType<typeof topTmdbReviews>,
  watch: WatchOfferView | null,
) {
  const seasons = (series.seasons ?? [])
    .filter((season) => typeof season.season_number === "number")
    .sort((a, b) => (a.season_number ?? 0) - (b.season_number ?? 0));
  return {
    tmdbId: series.id,
    name: series.name?.trim() || "Série",
    originalName: text(series.original_name),
    overview: text(series.overview),
    firstAirDate: series.first_air_date || null,
    lastAirDate: series.last_air_date || null,
    posterUrl: tmdbImageUrl(series.poster_path, "w500"),
    backdropUrl: tmdbImageUrl(series.backdrop_path, "w780"),
    genres: (series.genres ?? []).map((genre) => ({
      id: genre.id,
      name: genre.name,
    })),
    numberOfSeasons: series.number_of_seasons ?? seasons.length,
    numberOfEpisodes: series.number_of_episodes ?? 0,
    voteAverage: oneDecimal(series.vote_average),
    voteCount: series.vote_count ?? null,
    seasons: seasons.map((season) => ({
      seasonNumber: season.season_number ?? 0,
      name: season.name?.trim() || `Temporada ${season.season_number}`,
      overview: text(season.overview),
      airDate: season.air_date || null,
      episodeCount: season.episode_count ?? 0,
      posterUrl: tmdbImageUrl(season.poster_path, "w342"),
    })),
    tmdbReviews,
    watch,
  };
}

function toSeason(
  tmdbId: number,
  season: TmdbSeason,
  watch: WatchOfferView | null,
) {
  const episodes = (season.episodes ?? [])
    .filter((episode) => typeof episode.episode_number === "number")
    .sort((a, b) => (a.episode_number ?? 0) - (b.episode_number ?? 0));
  return {
    tmdbId,
    seasonNumber: season.season_number ?? 0,
    name: season.name?.trim() || `Temporada ${season.season_number ?? 0}`,
    overview: text(season.overview),
    airDate: season.air_date || null,
    posterUrl: tmdbImageUrl(season.poster_path, "w342"),
    episodes: episodes.map(toEpisode),
    watch,
  };
}

function toEpisode(episode: TmdbEpisode) {
  return {
    episodeNumber: episode.episode_number ?? 0,
    name: episode.name?.trim() || `Episódio ${episode.episode_number}`,
    overview: text(episode.overview),
    airDate: episode.air_date || null,
    runtime: episode.runtime ?? null,
    stillUrl: tmdbImageUrl(episode.still_path, "w780"),
    voteAverage: oneDecimal(episode.vote_average),
  };
}

function toSeriesCard(item: TmdbSeriesListItem) {
  return {
    tmdbId: item.id,
    name: item.name?.trim() || "Série",
    originalName: text(item.original_name),
    overview: text(item.overview),
    firstAirDate: item.first_air_date || null,
    posterUrl: tmdbImageUrl(item.poster_path, "w500"),
    backdropUrl: tmdbImageUrl(item.backdrop_path, "w780"),
    genres: genresFromIds(item.genre_ids ?? []),
    voteAverage: oneDecimal(item.vote_average),
    voteCount: item.vote_count ?? null,
    popularity: item.popularity ?? null,
  };
}

function cardFromRow(row: SeriesRow) {
  return {
    tmdbId: row.tmdbId,
    name: row.name,
    originalName: row.originalName,
    overview: row.overview,
    firstAirDate: row.firstAirDate,
    posterUrl: tmdbImageUrl(row.posterPath, "w500"),
    backdropUrl: tmdbImageUrl(row.backdropPath, "w780"),
    genres: row.genres
      .filter(isGenre)
      .map((key) => ({ key, label: GENRE_LABELS_PT[key] })),
    voteAverage: oneDecimal(row.voteAverage ?? undefined),
    voteCount: row.voteCount,
    popularity: row.popularity,
  };
}

function genresFromIds(ids: number[]) {
  return genresFromTmdbTvIds(ids).map((key) => ({
    key,
    label: GENRE_LABELS_PT[key],
  }));
}

function text(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function oneDecimal(value: number | undefined) {
  return typeof value === "number" ? Math.round(value * 10) / 10 : null;
}
