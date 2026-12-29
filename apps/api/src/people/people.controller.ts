import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { ApiZodOk, ApiZodQuery } from '../openapi';
import { z } from 'zod';
import { ListPageQuery, MovieId, PersonCardDto, PersonDto } from '../schemas';
import { PeopleService } from './people.service';

@ApiTags('pessoas')
@Controller('people')
export class PeopleController {
  constructor(@Inject(PeopleService) private readonly people: PeopleService) {}

  @Get('popular')
  @ApiOperation({ summary: 'Atores e atrizes em alta' })
  @ApiZodOk(z.array(PersonCardDto))
  @ApiZodQuery(ListPageQuery)
  popular(@Query({ schema: ListPageQuery }) query: ListPageQuery) {
    return this.people.list('popular', query.limit, query.offset);
  }

  @Get('actors')
  @ApiOperation({ summary: 'Atores em alta' })
  @ApiZodOk(z.array(PersonCardDto))
  @ApiZodQuery(ListPageQuery)
  actors(@Query({ schema: ListPageQuery }) query: ListPageQuery) {
    return this.people.list('actors', query.limit, query.offset);
  }

  @Get('actresses')
  @ApiOperation({ summary: 'Atrizes em alta' })
  @ApiZodOk(z.array(PersonCardDto))
  @ApiZodQuery(ListPageQuery)
  actresses(@Query({ schema: ListPageQuery }) query: ListPageQuery) {
    return this.people.list('actresses', query.limit, query.offset);
  }

  @Get(':tmdbId')
  @ApiOperation({
    summary: 'Pessoa e os filmes e séries em que ela trabalhou',
    description: 'O elenco de um título fica em /movies/:id/credits ou /series/:tmdbId/credits. Aqui é a ficha de quem você tocou.',
  })
  @ApiZodOk(PersonDto)
  @ApiNotFoundResponse({ description: 'Pessoa não encontrada' })
  @ApiParam({ name: 'tmdbId', schema: { type: 'integer', minimum: 1 } })
  details(@Param('tmdbId', { schema: MovieId }) tmdbId: number) {
    return this.people.details(tmdbId);
  }
}
