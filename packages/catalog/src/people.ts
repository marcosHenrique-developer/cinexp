import { movieCast, people, type Db, type NewPerson, type PersonRow } from '@cinex/db';
import { eq, sql } from 'drizzle-orm';
import type { TmdbCreditPerson, TmdbPeopleList } from './tmdb';

/** Quantos nomes do início do crédito o modelo e a recomendação enxergam. */
export const LEAD_CAST = 8;

export type PersonGender = 'woman' | 'man' | 'unknown';

export function personGender(value: number | null | undefined): PersonGender {
  if (value === 1) return 'woman';
  if (value === 2) return 'man';
  return 'unknown';
}

export function isActing(department: string | null | undefined) {
  const value = department?.trim().toLowerCase();
  return value === 'acting' || value === 'atuação';
}

export function fromTmdbPerson(item: TmdbPeopleList | TmdbCreditPerson, knownFor?: string | null): NewPerson {
  const department = 'known_for_department' in item ? item.known_for_department : null;
  return {
    tmdbId: item.id,
    name: item.name?.trim() || 'Pessoa',
    gender: personGender(item.gender),
    knownFor: knownFor ?? department ?? null,
    profilePath: item.profile_path ?? null,
    popularity: item.popularity ?? null,
  };
}

export async function upsertPeople(db: Db, items: NewPerson[]): Promise<PersonRow[]> {
  const saved: PersonRow[] = [];
  for (const values of items) {
    const { tmdbId: _ignored, ...update } = values;
    const [row] = await db
      .insert(people)
      .values(values)
      .onConflictDoUpdate({
        target: people.tmdbId,
        set: {
          name: update.name,
          profilePath: sql`coalesce(excluded.profile_path, ${people.profilePath})`,
          popularity: sql`coalesce(excluded.popularity, ${people.popularity})`,
          knownFor: sql`coalesce(excluded.known_for, ${people.knownFor})`,
          gender: sql`case when excluded.gender = 'unknown' then ${people.gender} else excluded.gender end`,
        },
      })
      .returning();
    if (row) saved.push(row);
  }
  return saved;
}

/** Troca o elenco salvo pelos protagonistas desta resposta do TMDB. */
export async function saveMovieCast(db: Db, movieId: number, cast: TmdbCreditPerson[]) {
  const leads = [...cast]
    .filter((person) => person.id && person.name?.trim())
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
    .slice(0, LEAD_CAST);
  if (!leads.length) return;
  const rows = await upsertPeople(
    db,
    leads.map((person) => fromTmdbPerson(person, 'Acting')),
  );
  const byTmdb = new Map(rows.map((row) => [row.tmdbId, row.id]));
  await db.transaction(async (tx) => {
    await tx.delete(movieCast).where(eq(movieCast.movieId, movieId));
    const values = leads.flatMap((person, index) => {
      const personId = byTmdb.get(person.id);
      if (!personId) return [];
      return [
        {
          movieId,
          personId,
          character: person.character?.trim() || null,
          billingOrder: person.order ?? index,
        },
      ];
    });
    if (values.length) await tx.insert(movieCast).values(values);
  });
}
