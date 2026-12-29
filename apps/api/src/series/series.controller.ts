import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { ApiZodOk, ApiZodQuery } from '../openapi';
import { z } from 'zod';
import { CurrentUser } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.service';
import {
  CreditsDto,
  ListPageQuery,
  MovieId,
  SeasonDetailsDto,
  SeasonNumber,
  SeriesCardDto,
  SeriesDetailsDto,
  SeriesRecommendationsDto,
} from '../schemas';
import { SeriesService } from './series.service';

@ApiTags('séries')
@Controller('series')
export class SeriesController {
  constructor(@Inject(SeriesService) private readonly series: SeriesService) {}

  @Get('airing-today')
  @ApiOperation({ summary: 'Séries com episódio indo ao ar hoje (fuso de São Paulo)' })
  @ApiZodOk(z.array(SeriesCardDto))
  @ApiZodQuery(ListPageQuery)
  airingToday(@Query({ schema: ListPageQuery }) query: ListPageQuery) {
    return this.series.list('airing-today', query.limit, query.offset);
  }

  @Get('on-the-air')
  @ApiOperation({ summary: 'Séries em exibição nesta temporada' })
  @ApiZodOk(z.array(SeriesCardDto))
  @ApiZodQuery(ListPageQuery)
  onTheAir(@Query({ schema: ListPageQuery }) query: ListPageQuery) {
    return this.series.list('on-the-air', query.limit, query.offset);
  }

  @Get('popular')
  @ApiOperation({ summary: 'Séries populares' })
  @ApiZodOk(z.array(SeriesCardDto))
  @ApiZodQuery(ListPageQuery)
  popular(@Query({ schema: ListPageQuery }) query: ListPageQuery) {
    return this.series.list('popular', query.limit, query.offset);
  }

  @Get('top-rated')
  @ApiOperation({ summary: 'Séries mais bem avaliadas no TMDB' })
  @ApiZodOk(z.array(SeriesCardDto))
  @ApiZodQuery(ListPageQuery)
  topRated(@Query({ schema: ListPageQuery }) query: ListPageQuery) {
    return this.series.list('top-rated', query.limit, query.offset);
  }

  @Get('recommended')
  @ApiOperation({
    summary: 'Séries perto do gosto da pessoa',
    description: 'Usa o mesmo vetor dos filmes. Sem série no modelo publicado, devolve as populares.',
  })
  @ApiZodOk(SeriesRecommendationsDto)
  @ApiZodQuery(ListPageQuery)
  recommended(@Query({ schema: ListPageQuery }) query: ListPageQuery, @CurrentUser() user: AuthUser | null) {
    return this.series.recommended(user?.id ?? null, query.limit, query.offset);
  }

  @Get(':tmdbId/credits')
  @ApiOperation({
    summary: 'Elenco e equipe da série',
    description: 'Uma pessoa aparece uma vez, com a quantidade de episódios. A ficha dela fica em /people/:tmdbId.',
  })
  @ApiZodOk(CreditsDto)
  @ApiNotFoundResponse({ description: 'Série não encontrada' })
  @ApiParam({ name: 'tmdbId', schema: { type: 'integer', minimum: 1 } })
  credits(@Param('tmdbId', { schema: MovieId }) tmdbId: number) {
    return this.series.credits(tmdbId);
  }

  @Get(':tmdbId')
  @ApiOperation({
    summary: 'Série no TMDB: temporadas, 3 resenhas mais bem avaliadas e onde assistir no Brasil',
  })
  @ApiZodOk(SeriesDetailsDto)
  @ApiNotFoundResponse({ description: 'Série não encontrada' })
  @ApiParam({ name: 'tmdbId', schema: { type: 'integer', minimum: 1 } })
  details(@Param('tmdbId', { schema: MovieId }) tmdbId: number) {
    return this.series.details(tmdbId);
  }

  @Get(':tmdbId/seasons/:number')
  @ApiOperation({
    summary: 'Episódios de uma temporada. Onde assistir é o da série: o TMDB não separa por temporada.',
  })
  @ApiZodOk(SeasonDetailsDto)
  @ApiNotFoundResponse({ description: 'Temporada não encontrada' })
  @ApiParam({ name: 'tmdbId', schema: { type: 'integer', minimum: 1 } })
  @ApiParam({ name: 'number', schema: { type: 'integer', minimum: 0 }, description: '0 são os especiais' })
  season(
    @Param('tmdbId', { schema: MovieId }) tmdbId: number,
    @Param('number', { schema: SeasonNumber }) seasonNumber: number,
  ) {
    return this.series.season(tmdbId, seasonNumber);
  }
}
