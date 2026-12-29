/**
 * Gêneros canônicos. TMDB e MovieLens nomeiam gêneros de jeitos diferentes
 * (e o TMDB traduz conforme o idioma), então o banco guarda sempre estas chaves.
 * A ORDEM importa: ela define as posições do vetor multi-hot que entra no modelo.
 */
export const GENRES = [
  'action',
  'adventure',
  'animation',
  'comedy',
  'crime',
  'documentary',
  'drama',
  'family',
  'fantasy',
  'history',
  'horror',
  'music',
  'mystery',
  'romance',
  'science_fiction',
  'thriller',
  'tv_movie',
  'war',
  'western',
] as const;

export type Genre = (typeof GENRES)[number];

export const GENRE_LABELS_PT: Record<Genre, string> = {
  action: 'Ação',
  adventure: 'Aventura',
  animation: 'Animação',
  comedy: 'Comédia',
  crime: 'Crime',
  documentary: 'Documentário',
  drama: 'Drama',
  family: 'Família',
  fantasy: 'Fantasia',
  history: 'História',
  horror: 'Terror',
  music: 'Música',
  mystery: 'Mistério',
  romance: 'Romance',
  science_fiction: 'Ficção científica',
  thriller: 'Suspense',
  tv_movie: 'Filme de TV',
  war: 'Guerra',
  western: 'Faroeste',
};

/** IDs de gênero de filme do TMDB (estáveis, independem do idioma). */
export const TMDB_GENRE_IDS: Record<number, Genre> = {
  28: 'action',
  12: 'adventure',
  16: 'animation',
  35: 'comedy',
  80: 'crime',
  99: 'documentary',
  18: 'drama',
  10751: 'family',
  14: 'fantasy',
  36: 'history',
  27: 'horror',
  10402: 'music',
  9648: 'mystery',
  10749: 'romance',
  878: 'science_fiction',
  53: 'thriller',
  10770: 'tv_movie',
  10752: 'war',
  37: 'western',
};

/** Gêneros do MovieLens (README do ml-32m) -> canônicos. "IMAX" e "(no genres listed)" são ignorados. */
const MOVIELENS_GENRES: Record<string, Genre[]> = {
  Action: ['action'],
  Adventure: ['adventure'],
  Animation: ['animation'],
  "Children's": ['family'],
  Children: ['family'],
  Comedy: ['comedy'],
  Crime: ['crime'],
  Documentary: ['documentary'],
  Drama: ['drama'],
  Fantasy: ['fantasy'],
  'Film-Noir': ['crime', 'mystery'],
  Horror: ['horror'],
  Musical: ['music'],
  Mystery: ['mystery'],
  Romance: ['romance'],
  'Sci-Fi': ['science_fiction'],
  Thriller: ['thriller'],
  War: ['war'],
  Western: ['western'],
};

/**
 * Gêneros de série do TMDB. Vários ids viram mais de um gênero canônico
 * (Action & Adventure, Sci-Fi & Fantasy). Reality, news e talk não entram no modelo.
 */
export const TMDB_TV_GENRE_IDS: Record<number, readonly Genre[]> = {
  10759: ['action', 'adventure'],
  16: ['animation'],
  35: ['comedy'],
  80: ['crime'],
  99: ['documentary'],
  18: ['drama'],
  10751: ['family'],
  10762: ['family'],
  9648: ['mystery'],
  10765: ['science_fiction', 'fantasy'],
  10766: ['drama'],
  10768: ['war'],
  37: ['western'],
};

export function genresFromTmdbIds(ids: number[]): Genre[] {
  return unique(ids.map((id) => TMDB_GENRE_IDS[id]).filter((g): g is Genre => !!g));
}

export function genresFromTmdbTvIds(ids: number[]): Genre[] {
  return unique(ids.flatMap((id) => TMDB_TV_GENRE_IDS[id] ?? []));
}

/** "Adventure|Children|Fantasy" -> ['adventure', 'family', 'fantasy'] */
export function genresFromMovieLens(pipeList: string): Genre[] {
  return unique(pipeList.split('|').flatMap((g) => MOVIELENS_GENRES[g.trim()] ?? []));
}

export function isGenre(value: string): value is Genre {
  return (GENRES as readonly string[]).includes(value);
}

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}
