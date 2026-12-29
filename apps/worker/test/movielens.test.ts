import { describe, expect, it } from 'vitest';
import { parseMovieLensTitle } from '../src/movielens';

describe('parseMovieLensTitle', () => {
  it('separa o ano e desfaz o artigo no fim', () => {
    expect(parseMovieLensTitle('Matrix, The (1999)')).toEqual({ title: 'The Matrix', year: 1999 });
    expect(parseMovieLensTitle('Misérables, Les (1995)')).toEqual({ title: 'Les Misérables', year: 1995 });
    expect(parseMovieLensTitle('Toy Story (1995)')).toEqual({ title: 'Toy Story', year: 1995 });
    expect(parseMovieLensTitle("Ocean's Eleven (2001) ")).toEqual({ title: "Ocean's Eleven", year: 2001 });
  });

  it('aceita título sem ano', () => {
    expect(parseMovieLensTitle('Black Mirror')).toEqual({ title: 'Black Mirror', year: null });
  });
});
