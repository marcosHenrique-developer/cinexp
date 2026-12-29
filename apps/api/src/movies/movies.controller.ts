import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiIdParam, ApiZodOk, ApiZodQuery } from '../openapi';
import { z } from 'zod';
import { CurrentUser } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.service';
import { RecommendationService } from '../recommendations/recommendations.service';
import {
  CreditsDto,
  MovieDetailsDto,
  ListPageQuery,
  MovieId,
  PopularMovieDto,
  ScoredMovieDto,
  SearchQuery,
  SearchResultDto,
  toMovieDto,
} from '../schemas';
import { MoviesService } from './movies.service';

@ApiTags('filmes')
@Controller('movies')
export class MoviesController {
  constructor(
    @Inject(MoviesService) private readonly movies: MoviesService,
    @Inject(RecommendationService) private readonly recs: RecommendationService,
  ) {}

  @Get('popular')
  @ApiOperation({ summary: 'Filmes populares, com notas externas' })
  @ApiZodOk(z.array(PopularMovieDto))
  @ApiZodQuery(ListPageQuery)
  popular(@Query({ schema: ListPageQuery }) query: ListPageQuery) {
    return this.movies.popular(query.limit, query.offset);
  }

  @Get('now-playing')
  @ApiOperation({ summary: 'Filmes em cartaz no Brasil' })
  @ApiZodOk(z.array(PopularMovieDto))
  @ApiZodQuery(ListPageQuery)
  nowPlaying(@Query({ schema: ListPageQuery }) query: ListPageQuery) {
    return this.movies.nowPlaying(query.limit, query.offset);
  }

  @Get('top-rated')
  @ApiOperation({ summary: 'Filmes mais bem avaliados no TMDB' })
  @ApiZodOk(z.array(PopularMovieDto))
  @ApiZodQuery(ListPageQuery)
  topRated(@Query({ schema: ListPageQuery }) query: ListPageQuery) {
    return this.movies.topRated(query.limit, query.offset);
  }

  @Get('search')
  @ApiOperation({
    summary: 'Busca por título. Devolve os filmes encontrados e sugestões parecidas.',
    description: 'Com intent=date, as sugestões seguem o gosto intermediário do casal e a busca entra no próximo treino.',
  })
  @ApiZodOk(SearchResultDto)
  @ApiZodQuery(SearchQuery)
  search(@Query({ schema: SearchQuery }) query: SearchQuery, @CurrentUser() user: AuthUser | null) {
    return this.movies.search(query.q, query.limit, user?.id ?? null, query.intent, query.offset);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detalhes do filme, notas, 3 resenhas do TMDB e onde assistir' })
  @ApiZodOk(MovieDetailsDto)
  @ApiNotFoundResponse({ description: 'Filme não encontrado' })
  @ApiIdParam()
  details(@Param('id', { schema: MovieId }) id: number, @CurrentUser() user: AuthUser | null) {
    return this.movies.details(id, user?.id ?? null);
  }

  @Get(':id/credits')
  @ApiOperation({
    summary: 'Elenco e equipe do filme',
    description: 'Uma resposta só: cast são os atores, crew é a equipe (direção, roteiro). A ficha da pessoa fica em /people/:tmdbId.',
  })
  @ApiZodOk(CreditsDto)
  @ApiNotFoundResponse({ description: 'Filme não encontrado' })
  @ApiIdParam()
  credits(@Param('id', { schema: MovieId }) id: number) {
    return this.movies.credits(id);
  }

  @Get(':id/similar')
  @ApiTags('recomendação')
  @ApiOperation({ summary: 'Filmes parecidos (vizinhos no espaço de vetores)' })
  @ApiZodOk(z.array(ScoredMovieDto))
  @ApiIdParam()
  @ApiZodQuery(ListPageQuery)
  async similar(@Param('id', { schema: MovieId }) id: number, @Query({ schema: ListPageQuery }) query: ListPageQuery) {
    const rows = await this.recs.similarMovies(id, query.limit, query.offset);
    return rows.map((x) => ({ movie: toMovieDto(x.movie), score: x.score }));
  }
}
