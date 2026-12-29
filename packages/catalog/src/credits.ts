import { tmdbImageUrl, type TmdbAggregateCredits, type TmdbMovieCredits, type TmdbPerson, type TmdbPersonCredits } from './tmdb';

export interface CreditPersonView {
  tmdbId: number;
  name: string;
  profileUrl: string | null;
  character: string | null;
  job: string | null;
  department: string | null;
  episodeCount: number | null;
}

export interface PersonWorkView {
  mediaType: 'movie' | 'series';
  tmdbId: number;
  title: string;
  posterUrl: string | null;
  character: string | null;
  job: string | null;
  year: number | null;
}

const CAST_LIMIT = 40;
const WORK_LIMIT = 20;

/** Cargos que a tela de detalhe mostra. O resto da equipe fica de fora. */
const CREW_JOBS = new Set([
  'Director',
  'Writer',
  'Screenplay',
  'Story',
  'Novel',
  'Creator',
  'Executive Producer',
]);

/**
 * Elenco e equipe de um filme ou de uma série.
 * No filme o TMDB manda os dois juntos. Na série usamos o agregado,
 * para a mesma pessoa não repetir a cada episódio.
 */
export function titleCredits(payload: TmdbMovieCredits | TmdbAggregateCredits) {
  const cast = isAggregate(payload.cast) ? byEpisodeThenName(payload.cast) : byOrder(payload.cast);
  return { cast: cast.slice(0, CAST_LIMIT), crew: notableCrew(payload.crew ?? []).slice(0, 15) };
}

export function personProfile(person: TmdbPerson, credits: TmdbPersonCredits) {
  return {
    tmdbId: person.id,
    name: person.name?.trim() || 'Pessoa',
    biography: text(person.biography),
    birthday: person.birthday || null,
    deathday: person.deathday || null,
    placeOfBirth: text(person.place_of_birth),
    profileUrl: tmdbImageUrl(person.profile_path, 'w342'),
    knownFor: text(person.known_for_department),
    credits: personWorks(credits),
  };
}

function byOrder(cast: TmdbMovieCredits['cast']) {
  return [...(cast ?? [])]
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
    .map(toCast)
    .filter((person): person is CreditPersonView => person !== null);
}

function byEpisodeThenName(cast: TmdbAggregateCredits['cast']) {
  return [...(cast ?? [])]
    .sort((a, b) => (b.total_episode_count ?? 0) - (a.total_episode_count ?? 0) || (a.order ?? 999) - (b.order ?? 999))
    .map(toCast)
    .filter((person): person is CreditPersonView => person !== null);
}

function isAggregate(cast: TmdbMovieCredits['cast'] | TmdbAggregateCredits['cast']): cast is TmdbAggregateCredits['cast'] {
  return (cast ?? []).some((person) => 'roles' in person || 'total_episode_count' in person);
}

function notableCrew(crew: NonNullable<TmdbMovieCredits['crew'] | TmdbAggregateCredits['crew']>) {
  const rows: CreditPersonView[] = [];
  for (const person of crew) {
    if ('jobs' in person && person.jobs?.length) {
      for (const job of person.jobs) {
        if (!job.job || !CREW_JOBS.has(job.job)) continue;
        const view = toCast({ ...person, job: job.job, character: undefined });
        if (view) rows.push({ ...view, episodeCount: job.episode_count ?? person.total_episode_count ?? null });
      }
      continue;
    }
    if (!person.job || !CREW_JOBS.has(person.job)) continue;
    const view = toCast(person);
    if (view) rows.push(view);
  }
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = `${row.tmdbId}:${row.job}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function toCast(person: {
  id: number;
  name?: string;
  profile_path?: string | null;
  character?: string;
  job?: string;
  department?: string;
  roles?: { character?: string; episode_count?: number }[];
  total_episode_count?: number;
}): CreditPersonView | null {
  const name = person.name?.trim();
  if (!name) return null;
  const role = person.roles?.find((item) => item.character?.trim()) ?? person.roles?.[0];
  return {
    tmdbId: person.id,
    name,
    profileUrl: tmdbImageUrl(person.profile_path, 'w185'),
    character: text(person.character) ?? text(role?.character),
    job: text(person.job),
    department: text(person.department),
    episodeCount: person.total_episode_count ?? role?.episode_count ?? null,
  };
}

function personWorks(credits: TmdbPersonCredits): PersonWorkView[] {
  const rows = [...(credits.cast ?? []), ...(credits.crew ?? [])]
    .filter((item) => item.media_type === 'movie' || item.media_type === 'tv')
    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
  const chosen = new Map<string, PersonWorkView>();
  for (const item of rows) {
    const view = toWork(item);
    const key = `${view.mediaType}:${view.tmdbId}`;
    const prev = chosen.get(key);
    if (!prev) chosen.set(key, view);
    else if (!prev.character && view.character) chosen.set(key, { ...view, job: prev.job ?? view.job });
  }
  return [...chosen.values()].slice(0, WORK_LIMIT);
}

function toWork(item: NonNullable<TmdbPersonCredits['cast']>[number]): PersonWorkView {
  const date = item.release_date || item.first_air_date || '';
  const year = Number(date.slice(0, 4));
  return {
    mediaType: item.media_type === 'tv' ? 'series' : 'movie',
    tmdbId: item.id,
    title: (item.title || item.name || 'Título').trim(),
    posterUrl: tmdbImageUrl(item.poster_path, 'w342'),
    character: text(item.character),
    job: text(item.job),
    year: Number.isFinite(year) && year > 0 ? year : null,
  };
}

function text(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}
