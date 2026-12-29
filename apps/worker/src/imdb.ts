import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import { movieExternalRatings, movies, type Db } from '@cinex/db';
import { isNotNull, sql } from 'drizzle-orm';

/**
 * Notas do IMDb a partir dos datasets oficiais (https://data.imdb.com/non-commercial-datasets/).
 * Atualizados diariamente; uso pessoal e NÃO comercial.
 * Arquivo: title.ratings.tsv.gz -> tconst, averageRating, numVotes
 */
export const IMDB_RATINGS_URL = 'https://datasets.imdbws.com/title.ratings.tsv.gz';

export async function importImdbRatings(db: Db, opts: { file?: string; minVotes?: number } = {}) {
  const known = await db.select({ id: movies.id, imdbId: movies.imdbId }).from(movies).where(isNotNull(movies.imdbId));
  const movieIdByImdb = new Map(known.map((m) => [m.imdbId!, m.id]));

  let source: NodeJS.ReadableStream;
  if (opts.file) {
    source = createReadStream(opts.file);
  } else {
    const res = await fetch(IMDB_RATINGS_URL);
    if (!res.ok || !res.body) throw new Error(`Falha ao baixar ${IMDB_RATINGS_URL}: HTTP ${res.status}`);
    source = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream);
  }

  const lines = createInterface({ input: source.pipe(createGunzip()), crlfDelay: Infinity });
  let batch: (typeof movieExternalRatings.$inferInsert)[] = [];
  let matched = 0;
  const flush = async () => {
    if (!batch.length) return;
    await db
      .insert(movieExternalRatings)
      .values(batch)
      .onConflictDoUpdate({
        target: [movieExternalRatings.movieId, movieExternalRatings.source],
        set: { score: sql.raw('excluded.score'), votes: sql.raw('excluded.votes'), updatedAt: new Date() },
      });
    matched += batch.length;
    batch = [];
  };

  for await (const line of lines) {
    const [tconst, avg, votes] = line.split('\t');
    const movieId = movieIdByImdb.get(tconst!);
    if (movieId === undefined) continue;
    const numVotes = Number(votes);
    if (numVotes < (opts.minVotes ?? 0)) continue;
    batch.push({ movieId, source: 'imdb', score: Number(avg), votes: numVotes });
    if (batch.length >= 1000) await flush();
  }
  await flush();
  return { matched, moviesWithImdbId: movieIdByImdb.size };
}
