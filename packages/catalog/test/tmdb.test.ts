import { describe, expect, it } from 'vitest';
import { fromTmdb, fromTmdbSeries, personProfile, titleCredits, TmdbClient, tmdbPageSlice, topTmdbReviews, watchOffer } from '../src';

describe('fromTmdb', () => {
  it('converte item de lista (genre_ids) sem marcar como sincronizado', () => {
    const m = fromTmdb({ id: 603, title: 'Matrix', release_date: '1999-03-31', genre_ids: [28, 878], popularity: 50 });
    expect(m).toMatchObject({ tmdbId: 603, releaseYear: 1999, genres: ['action', 'science_fiction'] });
    expect(m.syncedAt).toBeUndefined();
    expect(m.imdbId).toBeUndefined(); // não apaga imdbId já salvo
  });

  it('converte detalhes (genres + imdb_id) e marca como sincronizado', () => {
    const m = fromTmdb({ id: 603, title: 'Matrix', imdb_id: 'tt0133093', runtime: 136, genres: [{ id: 28, name: 'Ação' }] });
    expect(m).toMatchObject({ imdbId: 'tt0133093', runtime: 136, genres: ['action'] });
    expect(m.syncedAt).toBeInstanceOf(Date);
  });
});

describe('TmdbClient', () => {
  it('usa Bearer quando há access token e repete em 429', async () => {
    const calls: { url: string; auth?: string }[] = [];
    let first = true;
    const fetchImpl = (async (url: URL, init?: RequestInit) => {
      calls.push({ url: String(url), auth: (init?.headers as Record<string, string>).authorization });
      if (first) {
        first = false;
        return new Response('', { status: 429, headers: { 'retry-after': '0' } });
      }
      return Response.json({ page: 1, total_pages: 1, total_results: 0, results: [] });
    }) as unknown as typeof fetch;

    const client = new TmdbClient({ accessToken: 'tok', fetchImpl });
    await client.search('matrix');
    expect(calls).toHaveLength(2);
    expect(calls[0]!.auth).toBe('Bearer tok');
    expect(calls[0]!.url).toContain('query=matrix');
    expect(calls[0]!.url).not.toContain('api_key');
  });

  it('pede resenha sem idioma, para não esvaziar a lista em pt-BR', async () => {
    const fetchImpl = (async (url: URL) => {
      expect(String(url)).toContain('/movie/550/reviews');
      expect(String(url)).not.toContain('language=');
      return Response.json({ results: [] });
    }) as unknown as typeof fetch;
    const client = new TmdbClient({ accessToken: 'tok', fetchImpl });
    await client.movieReviews(550);
  });
});

describe('resenhas e onde assistir', () => {
  it('fica com as 3 notas mais altas e ignora resenha sem nota', () => {
    const picked = topTmdbReviews([
      { author: 'baixa', author_details: { rating: 4, username: 'a' }, content: 'ok', url: 'https://tmdb/a' },
      { author: 'sem nota', author_details: { username: 'b' }, content: 'longo' },
      { author: 'alta', author_details: { rating: 9, username: 'c', avatar_path: '/face.jpg' }, content: 'ótimo' },
      { author: 'média', author_details: { rating: 7, username: 'd' }, content: 'bom' },
      { author: 'topo', author_details: { rating: 10, username: 'e' }, content: 'melhor' },
    ]);
    expect(picked.map((review) => review.rating)).toEqual([10, 9, 7]);
    expect(picked[1]?.avatarUrl).toBe('https://image.tmdb.org/t/p/w185/face.jpg');
  });

  it('separa assinatura, aluguel e compra do Brasil', () => {
    const offer = watchOffer({
      results: {
        US: { flatrate: [{ provider_id: 8, provider_name: 'Netflix', display_priority: 1 }] },
        BR: {
          link: 'https://www.themoviedb.org/movie/550/watch?locale=BR',
          flatrate: [
            { provider_id: 384, provider_name: 'Max', display_priority: 2 },
            { provider_id: 8, provider_name: 'Netflix', display_priority: 0 },
          ],
          rent: [{ provider_id: 2, provider_name: 'Apple TV', display_priority: 1 }],
        },
      },
    });
    expect(offer?.region).toBe('BR');
    expect(offer?.stream.map((provider) => provider.name)).toEqual(['Netflix', 'Max']);
    expect(offer?.rent).toHaveLength(1);
    expect(offer?.buy).toEqual([]);
  });
});

describe('listas e créditos', () => {
  it('mapeia gênero de série para as chaves do modelo', () => {
    const row = fromTmdbSeries({
      id: 1396,
      name: 'Breaking Bad',
      first_air_date: '2008-01-20',
      genre_ids: [18, 80],
      vote_average: 8.9,
    });
    expect(row).toMatchObject({ tmdbId: 1396, year: 2008, genres: ['drama', 'crime'], voteAverage: 8.9 });
  });

  it('junta elenco e equipe e fica com os cargos da ficha', () => {
    const credits = titleCredits({
      cast: [
        { id: 2, name: 'Coadjuvante', character: 'Amigo', order: 2 },
        { id: 1, name: 'Estrela', character: 'Heroína', order: 0 },
      ],
      crew: [
        { id: 3, name: 'Direção', job: 'Director', department: 'Directing' },
        { id: 4, name: 'Figurino', job: 'Costume Design', department: 'Costume & Make-Up' },
      ],
    });
    expect(credits.cast.map((person) => person.name)).toEqual(['Estrela', 'Coadjuvante']);
    expect(credits.crew.map((person) => person.job)).toEqual(['Director']);
  });

  it('na série conta episódios e não repete a pessoa', () => {
    const credits = titleCredits({
      cast: [
        {
          id: 1,
          name: 'Bryan',
          total_episode_count: 62,
          roles: [{ character: 'Walter White', episode_count: 62 }],
        },
      ],
      crew: [
        {
          id: 9,
          name: 'Vince',
          department: 'Writing',
          total_episode_count: 62,
          jobs: [{ job: 'Creator', episode_count: 62 }],
        },
      ],
    });
    expect(credits.cast[0]).toMatchObject({ character: 'Walter White', episodeCount: 62 });
    expect(credits.crew[0]).toMatchObject({ job: 'Creator', episodeCount: 62 });
  });

  it('a ficha da pessoa mistura filme e série, sem repetir o título', () => {
    const person = personProfile(
      { id: 31, name: 'Tom Hanks', known_for_department: 'Acting' },
      {
        cast: [
          { id: 13, media_type: 'movie', title: 'Forrest Gump', character: 'Forrest', popularity: 80, release_date: '1994-07-06' },
          { id: 13, media_type: 'movie', title: 'Forrest Gump', job: 'Producer', popularity: 10 },
        ],
        crew: [{ id: 1396, media_type: 'tv', name: 'Breaking Bad', popularity: 40, first_air_date: '2008-01-20' }],
      },
    );
    expect(person.credits.map((work) => work.title)).toEqual(['Forrest Gump', 'Breaking Bad']);
    expect(person.credits[0]).toMatchObject({ mediaType: 'movie', character: 'Forrest', year: 1994 });
    expect(person.credits[1]?.mediaType).toBe('series');
  });

  it('recorta offset no meio da página do TMDB', async () => {
    const load = async (page: number) => ({
      page,
      total_pages: 2,
      total_results: 40,
      results: Array.from({ length: 20 }, (_, i) => (page - 1) * 20 + i),
    });
    await expect(tmdbPageSlice(load, 5, 18)).resolves.toEqual([18, 19, 20, 21, 22]);
  });
});
