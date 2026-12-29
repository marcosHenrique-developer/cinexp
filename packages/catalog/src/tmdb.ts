/**
 * Cliente mínimo do TMDB (https://developer.themoviedb.org).
 * Aceita o "API Read Access Token" (Bearer, recomendado) ou a "API Key" (v3).
 * Exige atribuição no app: logo do TMDB + "This product uses the TMDB API but is
 * not endorsed or certified by TMDB."
 */

export interface TmdbMovieListItem {
  id: number;
  title: string;
  original_title?: string;
  overview?: string;
  release_date?: string;
  genre_ids?: number[];
  original_language?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  popularity?: number;
  vote_average?: number;
  vote_count?: number;
}

export interface TmdbMovieDetails extends Omit<TmdbMovieListItem, "genre_ids"> {
  imdb_id?: string | null;
  runtime?: number | null;
  genres?: { id: number; name: string }[];
}

export interface TmdbReview {
  author?: string;
  author_details?: {
    name?: string;
    username?: string;
    avatar_path?: string | null;
    rating?: number | null;
  };
  content?: string;
  created_at?: string;
  url?: string;
}

export interface TmdbReviewPage {
  results?: TmdbReview[];
}

export interface TmdbWatchProvider {
  provider_id: number;
  provider_name: string;
  logo_path?: string | null;
  display_priority?: number;
}

export interface TmdbWatchRegion {
  link?: string;
  flatrate?: TmdbWatchProvider[];
  rent?: TmdbWatchProvider[];
  buy?: TmdbWatchProvider[];
}

export interface TmdbWatchProviders {
  results?: Record<string, TmdbWatchRegion>;
}

export interface TmdbSeasonSummary {
  name?: string;
  overview?: string;
  season_number?: number;
  episode_count?: number;
  air_date?: string | null;
  poster_path?: string | null;
}

export interface TmdbSeries {
  id: number;
  name?: string;
  original_name?: string | null;
  overview?: string;
  first_air_date?: string | null;
  last_air_date?: string | null;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: { id: number; name: string }[];
  number_of_seasons?: number;
  number_of_episodes?: number;
  vote_average?: number;
  vote_count?: number;
  seasons?: TmdbSeasonSummary[];
}

export interface TmdbEpisode {
  episode_number?: number;
  name?: string;
  overview?: string;
  air_date?: string | null;
  runtime?: number | null;
  still_path?: string | null;
  vote_average?: number;
}

export interface TmdbSeason {
  id?: number;
  name?: string;
  overview?: string;
  season_number?: number;
  air_date?: string | null;
  poster_path?: string | null;
  episodes?: TmdbEpisode[];
}

export interface TmdbSeriesListItem {
  id: number;
  name?: string;
  original_name?: string;
  overview?: string;
  first_air_date?: string;
  genre_ids?: number[];
  poster_path?: string | null;
  backdrop_path?: string | null;
  popularity?: number;
  vote_average?: number;
  vote_count?: number;
}

export interface TmdbCreditPerson {
  id: number;
  name?: string;
  profile_path?: string | null;
  character?: string;
  job?: string;
  department?: string;
  order?: number;
  popularity?: number;
  gender?: number;
}

export interface TmdbMovieCredits {
  cast?: TmdbCreditPerson[];
  crew?: TmdbCreditPerson[];
}

export interface TmdbAggregateCredits {
  cast?: (TmdbCreditPerson & {
    roles?: { character?: string; episode_count?: number }[];
    total_episode_count?: number;
  })[];
  crew?: (TmdbCreditPerson & {
    jobs?: { job?: string; episode_count?: number }[];
    total_episode_count?: number;
    department?: string;
  })[];
}

export interface TmdbPerson {
  id: number;
  name?: string;
  biography?: string;
  birthday?: string | null;
  deathday?: string | null;
  place_of_birth?: string | null;
  profile_path?: string | null;
  known_for_department?: string | null;
  gender?: number;
  popularity?: number;
}

export interface TmdbPersonCredit {
  id: number;
  media_type?: string;
  title?: string;
  name?: string;
  poster_path?: string | null;
  character?: string;
  job?: string;
  popularity?: number;
  release_date?: string;
  first_air_date?: string;
}

export interface TmdbPersonCredits {
  cast?: TmdbPersonCredit[];
  crew?: TmdbPersonCredit[];
}

export interface TmdbPeopleList {
  adult: boolean;
  gender: number;
  id: number;
  known_for: TmdbKnownForItem[];
  known_for_department: string;
  name: string;
  popularity: number;
  profile_path: string | null;
}

export type TmdbKnownForItem = TmdbKnownForMovie | TmdbKnownForTv;

interface TmdbKnownForBase {
  backdrop_path?: string | null;
  genre_ids: number[];
  id: number;
  original_language: string;
  overview: string;
  poster_path: string | null;
  vote_average: number;
  vote_count: number;
}

export interface TmdbKnownForMovie extends TmdbKnownForBase {
  media_type: "movie";
  adult: boolean;
  original_title: string;
  release_date: string;
  title: string;
  video: boolean;
}

export interface TmdbKnownForTv extends TmdbKnownForBase {
  media_type: "tv";
  first_air_date: string;
  name: string;
  origin_country: string[];
  original_name: string;
}

export interface TmdbPage<T> {
  page: number;
  total_pages: number;
  total_results: number;
  results: T[];
}

export interface TmdbConfig {
  accessToken?: string;
  apiKey?: string;
  language?: string;
  fetchImpl?: typeof fetch;
}

export class TmdbError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export class TmdbClient {
  private readonly base = "https://api.themoviedb.org/3";
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: TmdbConfig) {
    if (!config.accessToken && !config.apiKey)
      throw new Error("TMDB: defina TMDB_ACCESS_TOKEN ou TMDB_API_KEY");
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  static fromEnv(): TmdbClient | null {
    const accessToken = process.env.TMDB_ACCESS_TOKEN || undefined;
    const apiKey = process.env.TMDB_API_KEY || undefined;
    if (!accessToken && !apiKey) return null;
    return new TmdbClient({
      accessToken,
      apiKey,
      language: process.env.TMDB_LANGUAGE || "pt-BR",
    });
  }

  popular(page = 1) {
    return this.get<TmdbPage<TmdbMovieListItem>>("/movie/popular", {
      page: String(page),
    });
  }

  /** Em cartaz agora. `region` (ex.: BR) limita aos cinemas daquele país. */
  nowPlaying(page = 1, region?: string) {
    return this.get<TmdbPage<TmdbMovieListItem>>("/movie/now_playing", {
      page: String(page),
      ...(region ? { region } : {}),
    });
  }

  /** Mais bem avaliados no TMDB. */
  topRated(page = 1) {
    return this.get<TmdbPage<TmdbMovieListItem>>("/movie/top_rated", {
      page: String(page),
    });
  }

  /** Próximos lançamentos. */
  upcoming(page = 1) {
    return this.get<TmdbPage<TmdbMovieListItem>>("/movie/upcoming", {
      page: String(page),
    });
  }

  /** Lançados desde `sinceDate` (YYYY-MM-DD), mais populares primeiro, com o mínimo de votos pra evitar lixo. */
  releasedSince(sinceDate: string, page = 1, minVotes = 20) {
    return this.get<TmdbPage<TmdbMovieListItem>>("/discover/movie", {
      page: String(page),
      sort_by: "popularity.desc",
      include_adult: "false",
      "primary_release_date.gte": sinceDate,
      "vote_count.gte": String(minVotes),
    });
  }

  search(query: string, page = 1) {
    return this.get<TmdbPage<TmdbMovieListItem>>("/search/movie", {
      query,
      page: String(page),
      include_adult: "false",
    });
  }

  details(tmdbId: number) {
    return this.get<TmdbMovieDetails>(`/movie/${tmdbId}`);
  }

  /** Resenhas sem filtro de idioma: em pt-BR a lista costuma vir vazia. */
  movieReviews(tmdbId: number) {
    return this.get<TmdbReviewPage>(`/movie/${tmdbId}/reviews`, {}, 0, {
      language: null,
    });
  }

  movieWatchProviders(tmdbId: number) {
    return this.get<TmdbWatchProviders>(`/movie/${tmdbId}/watch/providers`);
  }

  /** Elenco e equipe do filme, numa resposta só. */
  movieCredits(tmdbId: number) {
    return this.get<TmdbMovieCredits>(`/movie/${tmdbId}/credits`);
  }

  series(tmdbId: number) {
    return this.get<TmdbSeries>(`/tv/${tmdbId}`);
  }

  seriesReviews(tmdbId: number) {
    return this.get<TmdbReviewPage>(`/tv/${tmdbId}/reviews`, {}, 0, {
      language: null,
    });
  }

  seriesWatchProviders(tmdbId: number) {
    return this.get<TmdbWatchProviders>(`/tv/${tmdbId}/watch/providers`);
  }

  season(tmdbId: number, seasonNumber: number) {
    return this.get<TmdbSeason>(`/tv/${tmdbId}/season/${seasonNumber}`);
  }

  seriesPopular(page = 1) {
    return this.seriesList("/tv/popular", page);
  }

  seriesTopRated(page = 1) {
    return this.seriesList("/tv/top_rated", page);
  }

  /** Episódios que vão ao ar hoje no fuso de São Paulo. */
  seriesAiringToday(page = 1) {
    return this.get<TmdbPage<TmdbSeriesListItem>>("/tv/airing_today", {
      page: String(page),
      timezone: "America/Sao_Paulo",
    });
  }

  seriesOnTheAir(page = 1) {
    return this.seriesList("/tv/on_the_air", page);
  }

  /** Uma pessoa por série, somando os episódios em que ela aparece. */
  seriesCredits(tmdbId: number) {
    return this.get<TmdbAggregateCredits>(`/tv/${tmdbId}/aggregate_credits`);
  }

  personPopular(page = 1) {
    return this.get<TmdbPage<TmdbPeopleList>>("/person/popular", {
      page: String(page),
    });
  }

  person(tmdbId: number) {
    return this.get<TmdbPerson>(`/person/${tmdbId}`);
  }

  /** Filmes e séries em que a pessoa trabalhou. */
  personCredits(tmdbId: number) {
    return this.get<TmdbPersonCredits>(`/person/${tmdbId}/combined_credits`);
  }

  private seriesList(path: string, page: number) {
    return this.get<TmdbPage<TmdbSeriesListItem>>(path, { page: String(page) });
  }

  private async get<T>(
    path: string,
    params: Record<string, string> = {},
    attempt = 0,
    options?: { language?: string | null },
  ): Promise<T> {
    const url = new URL(this.base + path);
    const language =
      options?.language === undefined
        ? (this.config.language ?? "pt-BR")
        : options.language;
    if (language) url.searchParams.set("language", language);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    if (!this.config.accessToken && this.config.apiKey)
      url.searchParams.set("api_key", this.config.apiKey);

    const res = await this.fetchImpl(url, {
      headers: {
        accept: "application/json",
        ...(this.config.accessToken
          ? { authorization: `Bearer ${this.config.accessToken}` }
          : {}),
      },
    });

    // Limite de requisições: espera e tenta de novo algumas vezes.
    if (res.status === 429 && attempt < 3) {
      const wait = Number(res.headers.get("retry-after") ?? 1) * 1000;
      await new Promise((r) => setTimeout(r, wait));
      return this.get<T>(path, params, attempt + 1, options);
    }
    if (!res.ok)
      throw new TmdbError(res.status, `TMDB ${res.status} em ${path}`);
    return (await res.json()) as T;
  }
}

/** Recorta uma janela limit/offset em páginas de 20 do TMDB. */
export async function tmdbPageSlice<T>(
  load: (page: number) => Promise<TmdbPage<T>>,
  limit: number,
  offset: number,
): Promise<T[]> {
  const size = 20;
  const first = Math.floor(offset / size) + 1;
  const last = Math.floor((offset + Math.max(limit, 1) - 1) / size) + 1;
  const collected: T[] = [];
  for (let page = first; page <= last; page++) {
    const res = await load(page);
    collected.push(...(res.results ?? []));
    if (page >= (res.total_pages || page)) break;
  }
  const skip = offset % size;
  return collected.slice(skip, skip + limit);
}

export const tmdbImageUrl = (
  path: string | null | undefined,
  size: "w185" | "w342" | "w500" | "w780" | "original" = "w500",
) => (path ? `https://image.tmdb.org/t/p/${size}${path}` : null);
