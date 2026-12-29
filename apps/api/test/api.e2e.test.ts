import { createDb, movies } from '@cinex/db';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Testa a API de ponta a ponta contra o Postgres local (pnpm db:up && pnpm db:migrate).
 * Sem banco, os testes são pulados. Usa ids de teste e limpa o que cria.
 */
process.env.AUTH_DEV_MODE = 'true';
process.env.SUPABASE_URL = '';

const USER = '00000000-0000-4000-8000-00000000e2e1';
const PARTNER = '00000000-0000-4000-8000-00000000e2e2';
const TMDB_ID = 999_000_001;

const { db, client } = createDb();
const dbUp = await db
  .execute(sql`select 1`)
  .then(() => true)
  .catch(() => false);

describe.skipIf(!dbUp)('API (e2e)', () => {
  let app: NestFastifyApplication;
  let movieId: number;
  const dev = { 'x-dev-user-id': USER };

  beforeAll(async () => {
    const { createApp } = await import('../src/bootstrap');
    app = (await createApp({ logger: false })).app;
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await db.execute(sql`delete from profiles where id in (${USER}, ${PARTNER}) or username in ('e2e_ada', 'e2e_bia')`);
    const [m] = await db
      .insert(movies)
      .values({ tmdbId: TMDB_ID, title: 'Filme de Teste E2E', genres: ['drama'], releaseYear: 2020 })
      .onConflictDoUpdate({ target: movies.tmdbId, set: { title: 'Filme de Teste E2E' } })
      .returning();
    movieId = m!.id;
  }, 30_000);

  afterAll(async () => {
    await db.execute(sql`delete from profiles where id in (${USER}, ${PARTNER}) or username in ('e2e_ada', 'e2e_bia')`);
    await db.execute(sql`delete from movies where tmdb_id = ${TMDB_ID}`);
    await app?.close();
    await client.end();
  }, 30_000);

  const call = (method: 'GET' | 'PUT' | 'PATCH' | 'DELETE' | 'POST', url: string, opts: { headers?: object; payload?: object } = {}) =>
    app.getHttpAdapter().getInstance().inject({ method, url, headers: opts.headers as never, payload: opts.payload });

  it('exige login nas rotas de /me', async () => {
    expect((await call('GET', '/me')).statusCode).toBe(401);
  });

  it('recusa token Bearer quando o Supabase não está configurado', async () => {
    expect((await call('GET', '/me', { headers: { authorization: 'Bearer abc' } })).statusCode).toBe(401);
  });

  it('cria o perfil no primeiro acesso (modo dev)', async () => {
    const res = await call('GET', '/me', { headers: dev });
    expect(res.statusCode).toBe(200);
    expect(res.json().id).toBe(USER);
    expect(res.json().needsWelcome).toBe(true);
    expect(res.json().favoriteGenres).toEqual([]);
    expect(res.json().couple).toBeNull();
  });

  it('grava o gosto na boas-vindas e devolve busca com sugestões', async () => {
    const taste = await call('PUT', '/me/taste', {
      headers: dev,
      payload: { genres: ['drama'], movieIds: [movieId], completeWelcome: true },
    });
    expect(taste.statusCode).toBe(200);
    expect(taste.json().needsWelcome).toBe(false);
    expect(taste.json().favoriteGenres.map((g: { key: string }) => g.key)).toEqual(['drama']);
    expect(taste.json().favoriteMovies.map((m: { id: number }) => m.id)).toEqual([movieId]);

    const search = await call('GET', `/movies/search?q=${encodeURIComponent('Filme de Teste E2E')}&limit=1&intent=date`, {
      headers: dev,
    });
    expect(search.statusCode).toBe(200);
    const body = search.json();
    expect(body.films.map((m: { id: number }) => m.id)).toContain(movieId);
    expect(Array.isArray(body.suggestions)).toBe(true);
    expect(body.suggestions.map((m: { id: number }) => m.id)).not.toContain(movieId);
  });

  it('recusa username que já pertence a outra conta', async () => {
    const partnerHeaders = { 'x-dev-user-id': PARTNER };
    await db.execute(sql`update profiles set username = null where username in ('e2e_taken', 'e2e_ada', 'e2e_bia')`);
    expect((await call('PATCH', '/me', { headers: dev, payload: { username: 'e2e_taken' } })).statusCode).toBe(200);
    const conflict = await call('PATCH', '/me', { headers: partnerHeaders, payload: { username: 'e2e_taken' } });
    expect(conflict.statusCode).toBe(409);
  });

  it('ativa o casal quando o convite é aceito', async () => {
    const partnerHeaders = { 'x-dev-user-id': PARTNER };
    expect((await call('GET', '/me', { headers: partnerHeaders })).statusCode).toBe(200);
    expect((await call('PATCH', '/me', { headers: dev, payload: { username: 'e2e_ada' } })).statusCode).toBe(200);
    expect((await call('PATCH', '/me', { headers: partnerHeaders, payload: { username: 'e2e_bia' } })).statusCode).toBe(200);

    const invited = await call('PUT', '/me/couple', { headers: dev, payload: { username: 'e2e_bia' } });
    expect(invited.statusCode).toBe(200);
    expect(invited.json().couple).toMatchObject({ status: 'pending', requestedByMe: true, partner: { username: 'e2e_bia' } });

    const accepted = await call('POST', '/me/couple/accept', { headers: partnerHeaders });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().couple.status).toBe('active');
  });

  it('valida a nota em meias estrelas', async () => {
    const bad = await call('PUT', `/me/ratings/${movieId}`, { headers: dev, payload: { score: 4.3 } });
    expect(bad.statusCode).toBe(400);
    const ok = await call('PUT', `/me/ratings/${movieId}`, { headers: dev, payload: { score: 4.5 } });
    expect(ok.statusCode).toBe(204);
  });

  it('favorita e reflete no detalhe do filme', async () => {
    expect((await call('PUT', `/me/favorites/${movieId}`, { headers: dev })).statusCode).toBe(204);
    const res = await call('GET', `/movies/${movieId}`, { headers: dev });
    expect(res.statusCode).toBe(200);
    expect(res.json().me).toEqual({ favorite: true, score: 4.5 });
    expect(res.json().community.favoritesCount).toBe(1);
  });

  it('404 pra filme inexistente e 400 pra id inválido', async () => {
    expect((await call('PUT', '/me/favorites/2147483000', { headers: dev })).statusCode).toBe(404);
    expect((await call('GET', '/movies/abc')).statusCode).toBe(400);
  });

  it('segue, comenta, guarda na watchlist e manda filme pro amigo', async () => {
    const partner = { 'x-dev-user-id': PARTNER };
    expect((await call('PATCH', '/me', { headers: dev, payload: { username: 'e2e_ada' } })).statusCode).toBe(200);
    expect((await call('PATCH', '/me', { headers: partner, payload: { username: 'e2e_bia' } })).statusCode).toBe(200);
    expect((await call('PUT', '/users/e2e_ada/follow', { headers: dev })).statusCode).toBe(400);

    expect((await call('PUT', '/users/e2e_ada/follow', { headers: partner })).statusCode).toBe(204);
    const comment = await call('POST', `/movies/${movieId}/comments`, {
      headers: partner,
      payload: { body: 'vale a sessão' },
    });
    expect(comment.statusCode).toBe(200);

    const wall = await call('GET', '/users/e2e_ada', { headers: partner });
    expect(wall.statusCode).toBe(200);
    expect(wall.json().followedByMe).toBe(true);
    expect(wall.json().counts.followers).toBe(1);

    const bia = await call('GET', '/users/e2e_bia', { headers: dev });
    expect(bia.statusCode).toBe(200);
    expect(bia.json().counts.comments).toBe(1);
    expect(bia.json().latestComments[0].body).toBe('vale a sessão');

    expect((await call('PUT', `/me/watchlist/${movieId}`, { headers: partner })).statusCode).toBe(204);
    const list = await call('GET', '/me/watchlist', { headers: partner });
    expect(list.json().map((m: { id: number }) => m.id)).toContain(movieId);

    expect((await call('PUT', `/me/watched/${movieId}`, { headers: partner })).statusCode).toBe(204);
    const watched = await call('GET', '/me/watched', { headers: partner });
    expect(watched.json().map((m: { id: number }) => m.id)).toContain(movieId);
    const afterWatch = await call('GET', '/me/watchlist', { headers: partner });
    expect(afterWatch.json().map((m: { id: number }) => m.id)).not.toContain(movieId);

    const sent = await call('POST', '/users/e2e_bia/suggestions', { headers: dev, payload: { movieId } });
    expect(sent.statusCode).toBe(201);
    const inbox = await call('GET', '/me/suggestions', { headers: partner });
    expect(inbox.statusCode).toBe(200);
    expect(inbox.json().received.map((s: { movie: { id: number } }) => s.movie.id)).toContain(movieId);

    expect((await call('PUT', `/me/ratings/${movieId}`, { headers: partner, payload: { score: 5 } })).statusCode).toBe(204);
    const after = await call('GET', '/me/suggestions', { headers: partner });
    expect(after.statusCode).toBe(200);
    expect(Array.isArray(after.json().drafts)).toBe(true);
  });

  it('recomendações nunca repetem o que o usuário já curtiu', async () => {
    const res = await call('GET', '/recommendations?limit=50', { headers: dev });
    expect(res.statusCode).toBe(200);
    const ids = res.json().items.map((i: { movie: { id: number } }) => i.movie.id);
    expect(ids).not.toContain(movieId);
  });

  it('pagina favoritos, notas, watchlist e assistidos', async () => {
    const tmdbIds = [999_000_101, 999_000_102, 999_000_103];
    const pageIds: number[] = [];
    const [watchedColumn] = await db.execute<{ exists: boolean }>(sql`
      select exists (
        select 1 from information_schema.columns
        where table_name = 'watchlist' and column_name = 'watched_at'
      ) as exists
    `);
    try {
      for (const [i, tmdbId] of tmdbIds.entries()) {
        const [row] = await db
          .insert(movies)
          .values({ tmdbId, title: `Página ${i}`, genres: ['drama'], releaseYear: 2020 })
          .onConflictDoUpdate({ target: movies.tmdbId, set: { title: `Página ${i}` } })
          .returning();
        pageIds.push(row!.id);
      }
      const [oldest, middle, newest] = pageIds as [number, number, number];
      const stamps = ['2090-01-01T00:00:00Z', '2090-06-01T00:00:00Z', '2090-12-01T00:00:00Z'];

      for (const id of pageIds) {
        expect((await call('PUT', `/me/favorites/${id}`, { headers: dev })).statusCode).toBe(204);
        expect((await call('PUT', `/me/ratings/${id}`, { headers: dev, payload: { score: 4 } })).statusCode).toBe(204);
      }
      for (const [i, id] of pageIds.entries()) {
        const at = stamps[i]!;
        await db.execute(sql`update favorites set created_at = ${at} where user_id = ${USER} and movie_id = ${id}`);
        await db.execute(sql`update ratings set updated_at = ${at} where user_id = ${USER} and movie_id = ${id}`);
      }

      const ids = (res: { json: () => { id: number }[] }) => res.json().map((m) => m.id);
      const favoritePage = await call('GET', '/me/favorites?limit=1&offset=1', { headers: dev });
      expect(favoritePage.statusCode).toBe(200);
      expect(ids(favoritePage)).toEqual([middle]);
      const favoriteFirst = await call('GET', '/me/favorites?limit=1', { headers: dev });
      expect(ids(favoriteFirst)).toEqual([newest]);

      const ratingPage = await call('GET', '/me/ratings?limit=2&offset=1', { headers: dev });
      expect(ratingPage.json().map((row: { movie: { id: number } }) => row.movie.id)).toEqual([middle, oldest]);

      expect((await call('GET', '/me/favorites?limit=51', { headers: dev })).statusCode).toBe(400);
      expect((await call('GET', '/me/ratings?offset=-1', { headers: dev })).statusCode).toBe(400);

      const popular = await call('GET', '/movies/popular?limit=1');
      expect(popular.statusCode).toBe(200);
      expect(popular.json()).toHaveLength(1);
      const popularNext = await call('GET', '/movies/popular?limit=1&offset=1');
      expect(popularNext.json()).toHaveLength(1);
      expect(popularNext.json()[0].id).not.toBe(popular.json()[0].id);

      const commentIds: string[] = [];
      for (const body of ['um', 'dois', 'tres']) {
        const created = await call('POST', `/movies/${movieId}/comments`, { headers: dev, payload: { body } });
        expect(created.statusCode).toBe(200);
        commentIds.push(created.json().id);
      }
      for (const [i, id] of commentIds.entries()) {
        await db.execute(sql`update comments set created_at = ${stamps[i]!} where id = ${id}`);
      }
      const commentPage = await call('GET', `/movies/${movieId}/comments?limit=1&offset=1`);
      expect(commentPage.statusCode).toBe(200);
      expect(commentPage.json().map((row: { id: string }) => row.id)).toEqual([commentIds[1]]);

      if (!watchedColumn?.exists) return;

      for (const id of pageIds) {
        expect((await call('PUT', `/me/watchlist/${id}`, { headers: dev })).statusCode).toBe(204);
      }
      for (const [i, id] of pageIds.entries()) {
        await db.execute(sql`update watchlist set created_at = ${stamps[i]!} where user_id = ${USER} and movie_id = ${id}`);
      }
      const wantPage = await call('GET', '/me/watchlist?limit=2', { headers: dev });
      expect(ids(wantPage)).toEqual([newest, middle]);
      expect((await call('GET', '/me/watchlist?offset=-1', { headers: dev })).statusCode).toBe(400);

      for (const id of pageIds) {
        expect((await call('PUT', `/me/watched/${id}`, { headers: dev })).statusCode).toBe(204);
      }
      for (const [i, id] of pageIds.entries()) {
        await db.execute(sql`update watchlist set watched_at = ${stamps[i]!} where user_id = ${USER} and movie_id = ${id}`);
      }
      const watchedPage = await call('GET', '/me/watched?limit=1&offset=2', { headers: dev });
      expect(ids(watchedPage)).toEqual([oldest]);
      const stillWant = await call('GET', '/me/watchlist?limit=20', { headers: dev });
      for (const id of pageIds) expect(ids(stillWant)).not.toContain(id);
    } finally {
      await db.execute(sql`delete from comments where user_id = ${USER} and movie_id = ${movieId}`);
      await db.execute(sql`delete from movies where tmdb_id in (${tmdbIds[0]!}, ${tmdbIds[1]!}, ${tmdbIds[2]!})`);
    }
  });
});
