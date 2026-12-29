import { enrichMovie, saveMovieCast, TmdbClient, upsertTmdbSeries, upsertTmdbMovies, type TmdbSeriesListItem } from "@cinex/catalog";
import { movieEmbeddings, movies, type Db } from "@cinex/db";
import { useBackend, type BackendName } from "@cinex/ml/train";
import { isNull, sql } from "drizzle-orm";
import { importImdbRatings } from "./imdb";
import { importMovieLensMovies } from "./movielens";
import { runTraining, type TrainJobOptions } from "./train";

/** Cada tarefa do worker como função: usada pela CLI e pelo agendador. */

type Log = (msg: string) => void;

export function requireTmdb() {
  const tmdb = TmdbClient.fromEnv();
  if (!tmdb)
    throw new Error("Defina TMDB_ACCESS_TOKEN ou TMDB_API_KEY no .env");
  return tmdb;
}

export async function movieLensImportJob(
  db: Db,
  datasetDir: string,
  log: Log = console.log,
) {
  const r = await importMovieLensMovies(db, datasetDir);
  log(
    `MovieLens: ${r.saved} filmes salvos | ${r.skipped} ignorados (sem tmdbId/duplicados)`,
  );
}

export async function tmdbPopularJob(
  db: Db,
  pages: number,
  log: Log = console.log,
) {
  const tmdb = requireTmdb();
  let total = 0;
  for (let page = 1; page <= pages; page++) {
    const res = await tmdb.popular(page);
    total += (await upsertTmdbMovies(db, res.results)).length;
  }
  log(`TMDB: ${total} filmes populares sincronizados (${pages} páginas)`);
}

/** Populares, mais bem avaliadas, no ar e estreando hoje. O próximo treino vira vetor delas. */
export async function tmdbSeriesJob(
  db: Db,
  pages: number,
  log: Log = console.log,
) {
  const tmdb = requireTmdb();
  const byId = new Map<number, TmdbSeriesListItem>();
  for (let page = 1; page <= pages; page++) {
    const [popular, topRated, airing, onAir] = await Promise.all([
      tmdb.seriesPopular(page),
      tmdb.seriesTopRated(page),
      tmdb.seriesAiringToday(page),
      tmdb.seriesOnTheAir(page),
    ]);
    for (const item of [
      ...popular.results,
      ...topRated.results,
      ...airing.results,
      ...onAir.results,
    ])
      byId.set(item.id, item);
  }
  await upsertTmdbSeries(db, [...byId.values()]);
  log(`TMDB: ${byId.size} séries sincronizadas (${pages} páginas)`);
}

/** Protagonistas dos filmes que ainda não têm elenco. O treino usa esses nomes. */
export async function tmdbCastJob(
  db: Db,
  limit: number,
  log: Log = console.log,
) {
  const tmdb = requireTmdb();
  const pending = await db
    .select({ id: movies.id, tmdbId: movies.tmdbId })
    .from(movies)
    .where(
      sql`not exists (select 1 from movie_cast where movie_cast.movie_id = ${movies.id})`,
    )
    .orderBy(sql`${movies.popularity} DESC NULLS LAST`, movies.id)
    .limit(limit);
  let ok = 0;
  let failed = 0;
  for (const movie of pending) {
    try {
      const credits = await tmdb.movieCredits(movie.tmdbId);
      await saveMovieCast(db, movie.id, credits.cast ?? []);
      ok++;
    } catch (err) {
      failed++;
      if (failed <= 5) log(`  elenco ${movie.tmdbId}: ${(err as Error).message}`);
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  log(
    `TMDB: elenco de ${ok}/${pending.length} filmes${failed ? ` (${failed} falharam)` : ""}`,
  );
}

/** Quantos anos pra trás um filme ainda conta como "recente" (busca no TMDB e fila de enriquecimento). */
export const RECENT_YEARS = 2;

/** Lançamentos: em cartaz + mais populares dos últimos RECENT_YEARS anos. */
export async function tmdbRecentJob(
  db: Db,
  pages: number,
  log: Log = console.log,
) {
  const tmdb = requireTmdb();
  const since = new Date();
  since.setFullYear(since.getFullYear() - RECENT_YEARS);
  const sinceDate = since.toISOString().slice(0, 10);
  const ids = new Set<number>();
  for (let page = 1; page <= pages; page++) {
    const [playing, released, upcoming] = await Promise.all([
      tmdb.nowPlaying(page),
      tmdb.releasedSince(sinceDate, page),
      tmdb.upcoming(page),
    ]);
    for (const m of await upsertTmdbMovies(db, [
      ...playing.results,
      ...released.results,
      ...upcoming.results,
    ]))
      ids.add(m.id);
  }
  log(
    `TMDB: ${ids.size} lançamentos sincronizados (em cartaz + desde ${sinceDate})`,
  );
}

/**
 * Completa com o TMDB (sinopse, pôster, imdbId, duração) os filmes pendentes. Ordem da fila:
 *  1. lançamentos (últimos RECENT_YEARS anos), mais populares primeiro
 *  2. filmes que o modelo já conhece (têm vetor)
 *  3. o resto, do mais novo pro mais antigo
 */
export async function tmdbEnrichJob(
  db: Db,
  limit: number,
  log: Log = console.log,
) {
  const tmdb = requireTmdb();
  const pending = await db
    .select({ id: movies.id, tmdbId: movies.tmdbId })
    .from(movies)
    .leftJoin(movieEmbeddings, sql`${movieEmbeddings.movieId} = ${movies.id}`)
    .where(isNull(movies.syncedAt))
    .orderBy(
      sql`(coalesce(${movies.releaseYear}, 0) >= extract(year from now())::int - ${RECENT_YEARS}) DESC`,
      sql`${movieEmbeddings.movieId} IS NOT NULL DESC`,
      sql`${movies.popularity} DESC NULLS LAST`,
      sql`${movies.releaseYear} DESC NULLS LAST`,
      movies.id,
    )
    .limit(limit);
  let ok = 0;
  let failed = 0;
  for (const m of pending) {
    try {
      await enrichMovie(db, tmdb, m);
      ok++;
    } catch (err) {
      failed++;
      if (failed <= 5) log(`  tmdb ${m.tmdbId}: ${(err as Error).message}`);
    }
    await new Promise((r) => setTimeout(r, 30)); // gentil com o limite do TMDB
  }
  log(
    `TMDB: ${ok}/${pending.length} filmes enriquecidos${failed ? ` (${failed} falharam)` : ""}`,
  );
}

export async function imdbRatingsJob(
  db: Db,
  opts: { file?: string; minVotes: number },
  log: Log = console.log,
) {
  const r = await importImdbRatings(db, opts);
  log(
    `IMDb: ${r.matched} notas gravadas (de ${r.moviesWithImdbId} filmes com imdbId)`,
  );
}

export async function trainJob(
  db: Db,
  opts: TrainJobOptions & { backend: BackendName },
) {
  const log = opts.log ?? console.log;
  log(`TF.js backend: ${await useBackend(opts.backend)}`);
  return runTraining(db, opts);
}

export interface DailyOptions {
  datasetDir?: string;
  tmdbPages: number;
  enrichLimit: number;
  imdbMinVotes: number;
  train: Omit<TrainJobOptions, "dataset" | "log"> & { backend: BackendName };
  log?: Log;
}

/**
 * Catálogo do dia: lançamentos, populares, séries, elenco e notas.
 * Roda todo dia. O treino fica em outro horário.
 * Falha numa fonte não interrompe as outras.
 */
export async function catalogPipeline(db: Db, opts: DailyOptions) {
  const log = opts.log ?? console.log;
  const step = async (name: string, fn: () => Promise<unknown>) => {
    const t = performance.now();
    try {
      await fn();
      log(`✓ ${name} (${((performance.now() - t) / 1000).toFixed(1)}s)`);
    } catch (err) {
      log(`✗ ${name}: ${(err as Error).message}`);
    }
  };

  if (TmdbClient.fromEnv()) {
    await step("TMDB lançamentos", () =>
      tmdbRecentJob(db, opts.tmdbPages, log),
    );
    await step("TMDB populares", () => tmdbPopularJob(db, opts.tmdbPages, log));
    await step("TMDB séries", () => tmdbSeriesJob(db, opts.tmdbPages, log));
    await step("TMDB elenco", () =>
      tmdbCastJob(db, Math.min(opts.enrichLimit, 80), log),
    );
    await step("TMDB enriquecimento", () =>
      tmdbEnrichJob(db, opts.enrichLimit, log),
    );
  } else {
    log("- TMDB sem credencial: pulando catálogo e enriquecimento");
  }
  await step("Notas do IMDb", () =>
    imdbRatingsJob(db, { minVotes: opts.imdbMinVotes }, log),
  );
}

/**
 * Catálogo e, em seguida, o treino.
 * O agendador chama isto segunda, quarta e sexta. O comando `daily` também.
 * Se o treino falhar, a rotina falha (o catálogo já foi tentado).
 */
export async function dailyPipeline(db: Db, opts: DailyOptions) {
  const log = opts.log ?? console.log;
  await catalogPipeline(db, opts);

  const t = performance.now();
  const result = await trainJob(db, {
    ...opts.train,
    dataset: opts.datasetDir,
    log,
  });
  log(
    `✓ Treino ${result.version}: ${result.published ? "publicado" : "NÃO publicado"} (${((performance.now() - t) / 1000).toFixed(0)}s)`,
  );
  return result;
}
