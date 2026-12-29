import { tmdbImageUrl } from "@cinex/catalog";
import type { Movie } from "@cinex/db";
import { GENRE_LABELS_PT, isGenre, type Genre } from "@cinex/ml";
import { z } from "zod";

/**
 * Formatos de resposta da API. Também viram o OpenAPI (/docs/json), de onde o app
 * mobile gera o client tipado (`openapi-typescript`).
 */

export const GenreDto = z.object({ key: z.string(), label: z.string() });

export const MovieDto = z.object({
  id: z.number(),
  tmdbId: z.number(),
  imdbId: z.string().nullable(),
  title: z.string(),
  originalTitle: z.string().nullable(),
  overview: z.string().nullable(),
  releaseDate: z.string().nullable(),
  releaseYear: z.number().nullable(),
  runtime: z.number().nullable(),
  genres: z.array(GenreDto),
  posterUrl: z.string().nullable(),
  backdropUrl: z.string().nullable(),
  popularity: z.number().nullable(),
});
export type MovieDto = z.infer<typeof MovieDto>;

export const ExternalRatingDto = z.object({
  source: z.enum(["tmdb", "imdb", "rotten_tomatoes", "metacritic"]),
  score: z.number().describe("0 a 10"),
  votes: z.number().nullable(),
});
export type ExternalRatingDto = z.infer<typeof ExternalRatingDto>;

/** Filme da lista popular, com as notas externas para a estrela da home. */
export const PopularMovieDto = MovieDto.extend({
  externalRatings: z.array(ExternalRatingDto),
});
export type PopularMovieDto = z.infer<typeof PopularMovieDto>;

/** Resenha do TMDB. Só entram as que têm nota de autor; o detalhe devolve as 3 mais altas. */
export const TmdbReviewDto = z.object({
  author: z.string(),
  username: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  rating: z.number().describe("nota do autor no TMDB, 0 a 10"),
  content: z.string(),
  createdAt: z.string(),
  url: z.string(),
});
export type TmdbReviewDto = z.infer<typeof TmdbReviewDto>;

export const WatchProviderDto = z.object({
  id: z.number(),
  name: z.string(),
  logoUrl: z.string().nullable(),
});

/** Onde assistir no Brasil. O TMDB não separa disponibilidade por temporada. */
export const WatchOfferDto = z.object({
  region: z.string(),
  link: z.string().nullable().describe("página do TMDB com a lista completa"),
  stream: z.array(WatchProviderDto).describe("assinatura"),
  rent: z.array(WatchProviderDto),
  buy: z.array(WatchProviderDto),
});
export type WatchOfferDto = z.infer<typeof WatchOfferDto>;

export const MovieDetailsDto = MovieDto.extend({
  externalRatings: z.array(ExternalRatingDto),
  tmdbReviews: z.array(TmdbReviewDto),
  watch: WatchOfferDto.nullable(),
  community: z.object({
    averageScore: z
      .number()
      .nullable()
      .describe("média das estrelas do Cinex (0.5–5)"),
    ratingsCount: z.number(),
    favoritesCount: z.number(),
  }),
  me: z
    .object({ favorite: z.boolean(), score: z.number().nullable() })
    .nullable()
    .describe("estado do usuário logado; null sem login"),
});

export const SeriesGenreDto = z.object({ id: z.number(), name: z.string() });

export const SeriesSeasonSummaryDto = z.object({
  seasonNumber: z.number(),
  name: z.string(),
  overview: z.string().nullable(),
  airDate: z.string().nullable(),
  episodeCount: z.number(),
  posterUrl: z.string().nullable(),
});

export const SeriesDetailsDto = z.object({
  tmdbId: z.number(),
  name: z.string(),
  originalName: z.string().nullable(),
  overview: z.string().nullable(),
  firstAirDate: z.string().nullable(),
  lastAirDate: z.string().nullable(),
  posterUrl: z.string().nullable(),
  backdropUrl: z.string().nullable(),
  genres: z.array(SeriesGenreDto),
  numberOfSeasons: z.number(),
  numberOfEpisodes: z.number(),
  voteAverage: z.number().nullable(),
  voteCount: z.number().nullable(),
  seasons: z.array(SeriesSeasonSummaryDto),
  tmdbReviews: z.array(TmdbReviewDto),
  watch: WatchOfferDto.nullable(),
});

export const EpisodeDto = z.object({
  episodeNumber: z.number(),
  name: z.string(),
  overview: z.string().nullable(),
  airDate: z.string().nullable(),
  runtime: z.number().nullable(),
  stillUrl: z.string().nullable(),
  voteAverage: z.number().nullable(),
});

export const SeasonDetailsDto = z.object({
  tmdbId: z.number(),
  seasonNumber: z.number(),
  name: z.string(),
  overview: z.string().nullable(),
  airDate: z.string().nullable(),
  posterUrl: z.string().nullable(),
  episodes: z.array(EpisodeDto),
  watch: WatchOfferDto.nullable(),
});

/** Temporada 0 são os especiais. */
export const SeasonNumber = z.coerce.number().int().min(0).max(200);

/** Cartão de série para as listas da home. O detalhe continua em /series/:tmdbId. */
export const SeriesCardDto = z.object({
  tmdbId: z.number(),
  name: z.string(),
  originalName: z.string().nullable(),
  overview: z.string().nullable(),
  firstAirDate: z.string().nullable(),
  posterUrl: z.string().nullable(),
  backdropUrl: z.string().nullable(),
  genres: z.array(GenreDto),
  voteAverage: z.number().nullable(),
  voteCount: z.number().nullable(),
  popularity: z.number().nullable(),
});
export type SeriesCardDto = z.infer<typeof SeriesCardDto>;

export const ScoredSeriesDto = z.object({
  series: SeriesCardDto,
  score: z.number(),
});

export const SeriesRecommendationsDto = z.object({
  source: z
    .enum(["model", "popular"])
    .describe("model = perto do gosto; popular = ainda sem vetor de série"),
  modelVersion: z.string().nullable(),
  items: z.array(ScoredSeriesDto),
});

/**
 * Elenco e equipe no mesmo payload. A ficha da pessoa (biografia e filmografia)
 * é outro recurso: o TMDB não manda isso dentro do crédito do título.
 */
export const CreditPersonDto = z.object({
  tmdbId: z.number(),
  name: z.string(),
  profileUrl: z.string().nullable(),
  character: z.string().nullable(),
  job: z.string().nullable(),
  department: z.string().nullable(),
  episodeCount: z
    .number()
    .nullable()
    .describe("quantos episódios, só em série"),
});

export const CreditsDto = z.object({
  cast: z.array(CreditPersonDto),
  crew: z.array(CreditPersonDto),
});

export const PersonWorkDto = z.object({
  mediaType: z.enum(["movie", "series"]),
  tmdbId: z.number(),
  title: z.string(),
  posterUrl: z.string().nullable(),
  character: z.string().nullable(),
  job: z.string().nullable(),
  year: z.number().nullable(),
});

export const PersonCardDto = z.object({
  tmdbId: z.number(),
  name: z.string(),
  profileUrl: z.string().nullable(),
  knownFor: z.string().nullable(),
  knownForTitles: z.array(z.string()).describe('filmes e séries pelos quais a pessoa é conhecida'),
  gender: z.enum(['woman', 'man', 'unknown']),
  popularity: z.number().nullable(),
});
export type PersonCardDto = z.infer<typeof PersonCardDto>;

export const PersonDto = z.object({
  tmdbId: z.number(),
  name: z.string(),
  biography: z.string().nullable(),
  birthday: z.string().nullable(),
  deathday: z.string().nullable(),
  placeOfBirth: z.string().nullable(),
  profileUrl: z.string().nullable(),
  knownFor: z.string().nullable(),
  credits: z
    .array(PersonWorkDto)
    .describe("filmes e séries mais conhecidos da pessoa"),
});

export const ScoredMovieDto = z.object({ movie: MovieDto, score: z.number() });

export const RecommendationsDto = z.object({
  source: z
    .enum(["model", "taste", "couple", "popular"])
    .describe(
      "taste = só o gosto declarado; couple = média dos dois; popular = sem sinal suficiente",
    ),
  modelVersion: z.string().nullable(),
  items: z.array(ScoredMovieDto),
});

export const SearchResultDto = z.object({
  films: z.array(PopularMovieDto).describe("filmes que bateram com a busca"),
  suggestions: z
    .array(PopularMovieDto)
    .describe("filmes parecidos com o resultado, no mesmo clima"),
});

export const SimilarUserDto = z.object({
  userId: z.string(),
  username: z.string().nullable(),
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  similarity: z.number(),
});

export const ProfileDto = z.object({
  id: z.string(),
  username: z.string().nullable(),
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  favoriteGenres: z.array(GenreDto),
  favoriteMovies: z.array(MovieDto),
  needsWelcome: z
    .boolean()
    .describe("true no primeiro acesso, até concluir a boas-vindas"),
  couple: z
    .object({
      status: z.enum(["pending", "active"]),
      requestedByMe: z.boolean(),
      partner: z.object({
        id: z.string(),
        username: z.string().nullable(),
        displayName: z.string().nullable(),
        avatarUrl: z.string().nullable(),
      }),
    })
    .nullable(),
  createdAt: z.string(),
});

export const UpdateProfileBody = z.object({
  username: z
    .string()
    .trim()
    .regex(
      /^[a-z0-9_]{3,20}$/,
      "use 3–20 caracteres: letras minúsculas, números e _",
    )
    .optional(),
  displayName: z.string().trim().min(1).max(60).optional(),
  avatarUrl: z.url().optional(),
});
export type UpdateProfileBody = z.infer<typeof UpdateProfileBody>;

export const TasteBody = z.object({
  genres: z
    .array(
      z
        .string()
        .refine(
          (value): value is Genre => isGenre(value),
          "gênero desconhecido",
        ),
    )
    .max(10),
  movieIds: z.array(z.number().int().positive()).max(30),
  completeWelcome: z
    .boolean()
    .optional()
    .describe("marca o fim da tela de boas-vindas"),
});
export type TasteBody = z.infer<typeof TasteBody>;

export const CoupleBody = z.object({
  username: z
    .string()
    .trim()
    .regex(
      /^[a-z0-9_]{3,20}$/,
      "use 3–20 caracteres: letras minúsculas, números e _",
    ),
});
export type CoupleBody = z.infer<typeof CoupleBody>;

export const RatingBody = z.object({
  score: z
    .number()
    .min(0.5)
    .max(5)
    .refine(
      (v) => Number.isInteger(v * 2),
      "use meias estrelas: 0.5, 1, 1.5 … 5",
    ),
});
export type RatingBody = z.infer<typeof RatingBody>;

export const MovieId = z.coerce.number().int().positive();
export const PageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type PageQuery = z.infer<typeof PageQuery>;

/** Lista longa do usuário. `limit` igual ao PageQuery; `offset` pula os itens já lidos. */
export const ListPageQuery = PageQuery.extend({
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});
export type ListPageQuery = z.infer<typeof ListPageQuery>;
export const SearchQuery = ListPageQuery.extend({
  q: z.string().trim().min(2),
  intent: z
    .enum(["date"])
    .optional()
    .describe("date = busca para assistir com o par"),
});
export type SearchQuery = z.infer<typeof SearchQuery>;

const SuggestionUserDto = z.object({
  id: z.string(),
  username: z.string().nullable(),
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
});

/** Filme enviado por alguém, ou rascunho que o Cinex propôs reenviar. */
export const SuggestionDto = z.object({
  id: z.string(),
  origin: z
    .enum(["friend", "system"])
    .describe("friend = a pessoa mandou; system = o Cinex propôs"),
  status: z
    .enum(["draft", "sent"])
    .describe("draft espera a pessoa reenviar; sent já foi"),
  createdAt: z.string(),
  movie: MovieDto,
  from: SuggestionUserDto,
  to: SuggestionUserDto,
  parentId: z
    .string()
    .nullable()
    .describe("sugestão recebida que originou este rascunho"),
});
export type SuggestionDto = z.infer<typeof SuggestionDto>;

export const SuggestionInboxDto = z.object({
  received: z.array(SuggestionDto),
  drafts: z.array(SuggestionDto),
});
export type SuggestionInboxDto = z.infer<typeof SuggestionInboxDto>;

export const SendSuggestionBody = z.object({
  movieId: z.number().int().positive(),
});
export type SendSuggestionBody = z.infer<typeof SendSuggestionBody>;

export const SuggestionIdeasDto = z.object({
  movies: z.array(MovieDto),
});

/** Recorte do mural. O padrão continua 10, que é o cartão do perfil. */
export const WallQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});
export type WallQuery = z.infer<typeof WallQuery>;

const PublicUserDto = z.object({
  id: z.string(),
  username: z.string().nullable(),
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
});

/** Comentário de um filme. O filme não entra de novo: a rota já é do filme. */
export const CommentDto = z.object({
  id: z.string(),
  body: z.string(),
  createdAt: z.string(),
  user: PublicUserDto,
});
export type CommentDto = z.infer<typeof CommentDto>;

export const CommentBody = z.object({
  body: z.string().trim().min(1).max(500),
});
export type CommentBody = z.infer<typeof CommentBody>;

/** Lista de comentários. Mesmo recorte das listas do usuário. */
export const CommentListQuery = ListPageQuery;
export type CommentListQuery = z.infer<typeof CommentListQuery>;

/** Mural público de um usuário. */
export const WallDto = z.object({
  id: z.string(),
  username: z.string(),
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  followedByMe: z.boolean().describe("o visitante logado segue este perfil"),
  counts: z.object({
    ratings: z.number(),
    comments: z.number(),
    followers: z.number(),
    following: z.number(),
  }),
  favoriteMovies: z.array(MovieDto),
  latestRatings: z.array(
    z.object({ movie: MovieDto, score: z.number(), updatedAt: z.string() }),
  ),
  latestComments: z.array(
    z.object({
      id: z.string(),
      body: z.string(),
      createdAt: z.string(),
      movie: MovieDto,
    }),
  ),
});
export type WallDto = z.infer<typeof WallDto>;

export function toMovieDto(m: Movie): MovieDto {
  return {
    id: m.id,
    tmdbId: m.tmdbId,
    imdbId: m.imdbId,
    title: m.title,
    originalTitle: m.originalTitle,
    overview: m.overview,
    releaseDate: m.releaseDate,
    releaseYear: m.releaseYear,
    runtime: m.runtime,
    genres: m.genres
      .filter(isGenre)
      .map((key) => ({ key, label: GENRE_LABELS_PT[key] })),
    posterUrl: tmdbImageUrl(m.posterPath, "w500"),
    backdropUrl: tmdbImageUrl(m.backdropPath, "w780"),
    popularity: m.popularity,
  };
}
