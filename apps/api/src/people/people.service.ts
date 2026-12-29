import {
  fromTmdbPerson,
  isActing,
  personGender,
  personProfile,
  tmdbImageUrl,
  TmdbError,
  upsertPeople,
  type TmdbClient,
  type TmdbPage,
  type TmdbPeopleList,
} from '@cinex/catalog';
import type { Db } from '@cinex/db';
import { Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DB, TMDB } from '../tokens';

export type PeopleListKind = 'popular' | 'actors' | 'actresses';

const KNOWN_FOR: Record<string, string> = {
  Acting: 'Atuação',
  Atuação: 'Atuação',
  Directing: 'Direção',
  Writing: 'Roteiro',
  Production: 'Produção',
};

@Injectable()
export class PeopleService {
  private readonly logger = new Logger(PeopleService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(TMDB) private readonly tmdb: TmdbClient | null,
  ) {}

  async list(kind: PeopleListKind, limit: number, offset: number) {
    const tmdb = this.client();
    const items = await collect(
      (person) => {
        if (!isActing(person.known_for_department)) return false;
        const gender = personGender(person.gender);
        if (kind === 'actors') return gender === 'man';
        if (kind === 'actresses') return gender === 'woman';
        return true;
      },
      limit,
      offset,
      (page) => tmdb.personPopular(page),
    );
    try {
      await upsertPeople(
        this.db,
        items.map((item) => fromTmdbPerson(item)),
      );
    } catch (err) {
      this.logger.warn(`Não gravei as pessoas no catálogo: ${(err as Error).message}`);
    }
    return items.map(toCard);
  }

  async details(tmdbId: number) {
    const tmdb = this.client();
    try {
      const [person, credits] = await Promise.all([tmdb.person(tmdbId), tmdb.personCredits(tmdbId)]);
      return personProfile(person, credits);
    } catch (err) {
      if (err instanceof TmdbError && err.status === 404) throw new NotFoundException('Pessoa não encontrada');
      throw err;
    }
  }

  private client() {
    if (!this.tmdb) throw new ServiceUnavailableException('TMDB não configurado');
    return this.tmdb;
  }
}

async function collect(
  match: (person: TmdbPeopleList) => boolean,
  limit: number,
  offset: number,
  load: (page: number) => Promise<TmdbPage<TmdbPeopleList>>,
) {
  const want = offset + limit;
  const found: TmdbPeopleList[] = [];
  for (let page = 1; page <= 25 && found.length < want; page++) {
    const res = await load(page);
    for (const person of res.results ?? []) if (match(person)) found.push(person);
    if (page >= (res.total_pages || page)) break;
  }
  return found.slice(offset, offset + limit);
}

function toCard(person: TmdbPeopleList) {
  const knownFor = person.known_for_department?.trim() || null;
  return {
    tmdbId: person.id,
    name: person.name?.trim() || 'Pessoa',
    profileUrl: tmdbImageUrl(person.profile_path, 'w342'),
    knownFor: knownFor ? (KNOWN_FOR[knownFor] ?? knownFor) : null,
    knownForTitles: (person.known_for ?? [])
      .slice(0, 3)
      .map((item) => (item.media_type === 'movie' ? item.title : item.name))
      .filter((title) => title.trim()),
    gender: personGender(person.gender),
    popularity: person.popularity ?? null,
  };
}
