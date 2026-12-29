import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { movies, type Db } from '@cinex/db';
import { genresFromMovieLens } from '@cinex/ml';
import { parse } from 'csv-parse/sync';
import { sql } from 'drizzle-orm';

/**
 * MovieLens (https://grouplens.org/datasets/movielens/).
 * Licença: pesquisa/estudo, sem uso comercial sem autorização; citar
 * Harper & Konstan (2015). Os arquivos ficam em data/ (fora do Git).
 */

export function assertDataset(dir: string) {
  for (const f of ['movies.csv', 'links.csv', 'ratings.csv']) {
    if (!existsSync(resolve(dir, f))) {
      throw new Error(
        `Não achei ${f} em ${dir}. Baixe e descompacte o dataset (ex.: ml-latest-small.zip) de https://grouplens.org/datasets/movielens/ em data/`,
      );
    }
  }
}

/** "Matrix, The (1999)" -> { title: "The Matrix", year: 1999 } */
export function parseMovieLensTitle(raw: string): { title: string; year: number | null } {
  const m = raw.trim().match(/^(.*?)\s*\((\d{4})(?:[–-]\d{0,4})?\)\s*$/);
  let title = (m ? m[1]! : raw).trim();
  const year = m ? Number(m[2]) : null;
  const article = title.match(/^(.*), (The|A|An|Les|La|Le|L'|Il|El|Der|Die|Das|O|Os|As)$/);
  if (article) title = `${article[2]}${article[2]!.endsWith("'") ? '' : ' '}${article[1]}`;
  return { title, year };
}

/**
 * Cria filmes "stub" a partir de movies.csv + links.csv: ids (MovieLens, TMDB, IMDb),
 * título e gêneros. Sinopse/pôster vêm depois, do TMDB. Não sobrescreve filmes já
 * sincronizados com o TMDB, só associa o movielensId.
 */
export async function importMovieLensMovies(db: Db, dir: string) {
  assertDataset(dir);
  const read = (f: string) => parse(readFileSync(resolve(dir, f)), { columns: true, skip_empty_lines: true }) as Record<string, string>[];
  const links = new Map(read('links.csv').map((l) => [l.movieId!, l]));

  const seenTmdb = new Set<number>();
  const rows: (typeof movies.$inferInsert)[] = [];
  let skipped = 0;
  for (const m of read('movies.csv')) {
    const link = links.get(m.movieId!);
    const tmdbId = Number(link?.tmdbId);
    // Sem tmdbId não dá pra ligar ao catálogo; tmdbId repetido acontece no links.csv.
    if (!link || !Number.isInteger(tmdbId) || tmdbId <= 0 || seenTmdb.has(tmdbId)) {
      skipped++;
      continue;
    }
    seenTmdb.add(tmdbId);
    const { title, year } = parseMovieLensTitle(m.title!);
    rows.push({
      tmdbId,
      movielensId: Number(m.movieId),
      imdbId: link.imdbId ? `tt${link.imdbId.padStart(7, '0')}` : null,
      title,
      releaseYear: year,
      genres: genresFromMovieLens(m.genres ?? ''),
    });
  }

  let saved = 0;
  for (let i = 0; i < rows.length; i += 1000) {
    const batch = rows.slice(i, i + 1000);
    try {
      await upsertStubs(db, batch);
      saved += batch.length;
    } catch {
      // Algum conflito (ex.: imdbId já usado por outro tmdbId): tenta um a um e pula os problemáticos.
      for (const row of batch) {
        try {
          await upsertStubs(db, [row]);
          saved++;
        } catch {
          skipped++;
        }
      }
    }
  }
  return { saved, skipped };
}

function upsertStubs(db: Db, rows: (typeof movies.$inferInsert)[]) {
  const keepIfSynced = (col: string) =>
    sql.raw(`CASE WHEN movies.synced_at IS NULL THEN excluded.${col} ELSE movies.${col} END`);
  return db
    .insert(movies)
    .values(rows)
    .onConflictDoUpdate({
      target: movies.tmdbId,
      set: {
        movielensId: sql.raw('excluded.movielens_id'),
        imdbId: sql.raw('COALESCE(movies.imdb_id, excluded.imdb_id)'),
        title: keepIfSynced('title'),
        releaseYear: keepIfSynced('release_year'),
        genres: keepIfSynced('genres'),
      },
    });
}

export interface RatingFilter {
  /** Nota mínima pra virar "curtiu". */
  minRating: number;
  /** Ignora notas anteriores a este ano. */
  sinceYear?: number;
  /** Limita a quantidade de usuários (os primeiros do arquivo). Útil no ml-32m. */
  maxUsers?: number;
}

/**
 * Lê ratings.csv em streaming (o do ml-32m tem 32 milhões de linhas e ~900 MB)
 * e devolve só as interações positivas, já no id de filme do nosso banco.
 */
export async function* readPositiveRatings(dir: string, movieIdByMl: Map<number, number>, filter: RatingFilter) {
  const since = filter.sinceYear ? Date.UTC(filter.sinceYear, 0, 1) / 1000 : 0;
  const lines = createInterface({ input: createReadStream(resolve(dir, 'ratings.csv')), crlfDelay: Infinity });
  const users = new Set<string>();
  let first = true;
  for await (const line of lines) {
    if (first) {
      first = false;
      continue;
    }
    const [userId, mlMovieId, rating, ts] = line.split(',');
    if (!userId || Number(rating) < filter.minRating || Number(ts) < since) continue;
    if (filter.maxUsers && !users.has(userId)) {
      if (users.size >= filter.maxUsers) break; // arquivo vem ordenado por userId
      users.add(userId);
    }
    const movieId = movieIdByMl.get(Number(mlMovieId));
    if (movieId === undefined) continue;
    yield { userKey: `ml:${userId}`, movieId, ts: Number(ts) };
  }
}
