import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

/** Dimensão dos vetores da Two-Tower. Mudar aqui exige nova migration e retreino. */
export const EMBEDDING_DIM = 64;

// ---------------------------------------------------------------------------
// Usuários
// ---------------------------------------------------------------------------

/**
 * Perfil público. O `id` é o mesmo do usuário em `auth.users` do Supabase:
 * o login fica com o Supabase, o resto dos dados fica aqui.
 */
export const profiles = pgTable('profiles', {
  id: uuid('id').primaryKey(),
  username: text('username').unique(),
  displayName: text('display_name'),
  avatarUrl: text('avatar_url'),
  /** Chaves de gênero que a pessoa disse que gosta. Editável no perfil e na boas-vindas. */
  favoriteGenres: text('favorite_genres').array().notNull().default(sql`'{}'::text[]`),
  /** Filmes que a pessoa disse que gosta, na ordem em que escolheu. */
  favoriteMovieIds: integer('favorite_movie_ids').array().notNull().default(sql`'{}'::integer[]`),
  /** Preenchido ao concluir a boas-vindas. Null = primeiro acesso. */
  onboardedAt: timestamp('onboarded_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Par (namorado, cônjuge). `pending` até a outra pessoa aceitar;
 * `active` mistura o gosto dos dois nas recomendações.
 * Uma pessoa só entra em um casal por vez.
 */
export const couples = pgTable(
  'couples',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    requesterId: uuid('requester_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['pending', 'active'] }).notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('couples_requester_idx').on(t.requesterId),
    index('couples_partner_idx').on(t.partnerId),
    check('couples_not_self', sql`${t.requesterId} <> ${t.partnerId}`),
  ],
);

// ---------------------------------------------------------------------------
// Catálogo
// ---------------------------------------------------------------------------

/**
 * Filmes. Podem nascer de duas formas:
 *  - import do MovieLens (links.csv): só ids + título + gêneros ("stub", `syncedAt` nulo)
 *  - sync do TMDB: dados completos (sinopse, pôster...)
 * O TMDB é a fonte da verdade; stubs são enriquecidos sob demanda ou em lote.
 */
export const movies = pgTable(
  'movies',
  {
    id: serial('id').primaryKey(),
    tmdbId: integer('tmdb_id').notNull().unique(),
    imdbId: text('imdb_id').unique(), // formato "tt0114709"
    movielensId: integer('movielens_id').unique(),
    title: text('title').notNull(),
    originalTitle: text('original_title'),
    overview: text('overview'),
    releaseDate: text('release_date'), // "YYYY-MM-DD" como vem do TMDB
    releaseYear: integer('release_year'),
    runtime: integer('runtime'),
    genres: text('genres').array().notNull().default(sql`'{}'::text[]`),
    originalLanguage: text('original_language'),
    posterPath: text('poster_path'),
    backdropPath: text('backdrop_path'),
    popularity: real('popularity'),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('movies_popularity_idx').on(t.popularity),
    index('movies_title_trgm_idx').using('gin', sql`${t.title} gin_trgm_ops`),
  ],
);

export const ratingSource = pgEnum('rating_source', [
  'tmdb',
  'imdb',
  'rotten_tomatoes',
  'metacritic',
]);

/** Notas de fontes externas, todas normalizadas pra escala 0–10. */
export const movieExternalRatings = pgTable(
  'movie_external_ratings',
  {
    movieId: integer('movie_id')
      .notNull()
      .references(() => movies.id, { onDelete: 'cascade' }),
    source: ratingSource('source').notNull(),
    score: real('score').notNull(),
    votes: integer('votes'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.movieId, t.source] })],
);

// ---------------------------------------------------------------------------
// Interações (os sinais que treinam o modelo)
// ---------------------------------------------------------------------------

export const favorites = pgTable(
  'favorites',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    movieId: integer('movie_id')
      .notNull()
      .references(() => movies.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.movieId] }), index('favorites_movie_idx').on(t.movieId)],
);

/** Estrelas do Cinex: 0.5 a 5.0 em meias estrelas, mesma escala do MovieLens. */
export const ratings = pgTable(
  'ratings',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    movieId: integer('movie_id')
      .notNull()
      .references(() => movies.id, { onDelete: 'cascade' }),
    score: real('score').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.movieId] }), index('ratings_movie_idx').on(t.movieId)],
);

/**
 * Filmes que a pessoa buscou na tela de assistir com o par.
 * O próximo treino trata isso como variação do casal (comédia romântica, etc.).
 */
export const searchSignals = pgTable(
  'search_signals',
  {
    id: serial('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    movieId: integer('movie_id')
      .notNull()
      .references(() => movies.id, { onDelete: 'cascade' }),
    context: text('context', { enum: ['date'] }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('search_signals_user_movie_context').on(t.userId, t.movieId, t.context),
    index('search_signals_user_idx').on(t.userId),
  ],
);

/** Quem segue quem. O mural e as sugestões entre amigos usam esta relação. */
export const follows = pgTable(
  'follows',
  {
    followerId: uuid('follower_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    followingId: uuid('following_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.followerId, t.followingId] }),
    index('follows_following_idx').on(t.followingId),
    check('follows_not_self', sql`${t.followerId} <> ${t.followingId}`),
  ],
);

/**
 * Lista do usuário. `watchedAt` nulo = quero assistir. Preenchido = assistido.
 * Nenhum dos dois é curtida: não entram no treino como positivo.
 * Assistido sai das recomendações; quero assistir continua podendo aparecer.
 */
export const watchlist = pgTable(
  'watchlist',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    movieId: integer('movie_id')
      .notNull()
      .references(() => movies.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    watchedAt: timestamp('watched_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.movieId] }), index('watchlist_movie_idx').on(t.movieId)],
);

export const comments = pgTable(
  'comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    movieId: integer('movie_id')
      .notNull()
      .references(() => movies.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('comments_user_idx').on(t.userId), index('comments_movie_idx').on(t.movieId)],
);

/**
 * Filme enviado de uma pessoa para outra.
 * `friend` + `sent`: a pessoa mandou de propósito.
 * `system` + `draft`: o Cinex propôs o próximo filme depois que ela avaliou
 * ou colocou na watchlist o que o amigo enviou. Ela reenvia e a linha vira `sent`.
 */
export const movieSuggestions = pgTable(
  'movie_suggestions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    fromUserId: uuid('from_user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    toUserId: uuid('to_user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    movieId: integer('movie_id')
      .notNull()
      .references(() => movies.id, { onDelete: 'cascade' }),
    origin: text('origin', { enum: ['friend', 'system'] }).notNull(),
    parentId: uuid('parent_id').references((): AnyPgColumn => movieSuggestions.id, { onDelete: 'set null' }),
    status: text('status', { enum: ['draft', 'sent'] }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('movie_suggestions_to_idx').on(t.toUserId),
    index('movie_suggestions_from_idx').on(t.fromUserId),
    index('movie_suggestions_movie_idx').on(t.movieId),
    check('movie_suggestions_not_self', sql`${t.fromUserId} <> ${t.toUserId}`),
  ],
);

// ---------------------------------------------------------------------------
// Modelo e vetores
// ---------------------------------------------------------------------------

/**
 * Cada treino vira uma linha aqui. `userTower` guarda os pesos (pequenos) da torre
 * do usuário em JSON, pra API calcular o vetor de um usuário na hora, sem TF.js.
 */
export const modelRuns = pgTable('model_runs', {
  id: serial('id').primaryKey(),
  version: text('version').notNull().unique(),
  status: text('status', { enum: ['running', 'completed', 'failed'] }).notNull(),
  published: boolean('published').notNull().default(false),
  params: jsonb('params').notNull(),
  metrics: jsonb('metrics'),
  userTower: jsonb('user_tower'),
  error: text('error'),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
});

export const movieEmbeddings = pgTable(
  'movie_embeddings',
  {
    movieId: integer('movie_id')
      .primaryKey()
      .references(() => movies.id, { onDelete: 'cascade' }),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIM }).notNull(),
    modelVersion: text('model_version').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('movie_embeddings_hnsw').using('hnsw', t.embedding.op('vector_cosine_ops'))],
);

export const userEmbeddings = pgTable(
  'user_embeddings',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIM }).notNull(),
    modelVersion: text('model_version').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('user_embeddings_hnsw').using('hnsw', t.embedding.op('vector_cosine_ops'))],
);

/**
 * Séries do TMDB. Não há nota do MovieLens pra elas: o treino publica o vetor
 * só pelo conteúdo (gêneros, ano, nota), no mesmo espaço dos filmes.
 */
export const series = pgTable(
  'series',
  {
    id: serial('id').primaryKey(),
    tmdbId: integer('tmdb_id').notNull().unique(),
    name: text('name').notNull(),
    originalName: text('original_name'),
    overview: text('overview'),
    firstAirDate: text('first_air_date'),
    year: integer('year'),
    genres: text('genres').array().notNull().default(sql`'{}'::text[]`),
    posterPath: text('poster_path'),
    backdropPath: text('backdrop_path'),
    popularity: real('popularity'),
    voteAverage: real('vote_average'),
    voteCount: integer('vote_count'),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('series_popularity_idx').on(t.popularity)],
);

export const seriesEmbeddings = pgTable(
  'series_embeddings',
  {
    seriesId: integer('series_id')
      .primaryKey()
      .references(() => series.id, { onDelete: 'cascade' }),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIM }).notNull(),
    modelVersion: text('model_version').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('series_embeddings_hnsw').using('hnsw', t.embedding.op('vector_cosine_ops'))],
);

/**
 * Atores e atrizes. O elenco de cada filme aponta pra cá, e o treino usa
 * os protagonistas como conteúdo: quem curte o Tom Hanks puxa outros filmes dele.
 */
export const people = pgTable('people', {
  id: serial('id').primaryKey(),
  tmdbId: integer('tmdb_id').notNull().unique(),
  name: text('name').notNull(),
  gender: text('gender', { enum: ['woman', 'man', 'unknown'] }).notNull().default('unknown'),
  knownFor: text('known_for'),
  profilePath: text('profile_path'),
  popularity: real('popularity'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Protagonistas do filme, na ordem do crédito. Só os primeiros entram no modelo. */
export const movieCast = pgTable(
  'movie_cast',
  {
    movieId: integer('movie_id')
      .notNull()
      .references(() => movies.id, { onDelete: 'cascade' }),
    personId: integer('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    character: text('character'),
    billingOrder: integer('billing_order').notNull(),
  },
  (t) => [primaryKey({ columns: [t.movieId, t.personId] }), index('movie_cast_person_idx').on(t.personId)],
);

export type Movie = typeof movies.$inferSelect;
export type NewMovie = typeof movies.$inferInsert;
export type SeriesRow = typeof series.$inferSelect;
export type NewSeries = typeof series.$inferInsert;
export type PersonRow = typeof people.$inferSelect;
export type NewPerson = typeof people.$inferInsert;
export type Profile = typeof profiles.$inferSelect;
