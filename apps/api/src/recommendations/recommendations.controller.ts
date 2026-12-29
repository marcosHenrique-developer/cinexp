import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiZodOk, ApiZodQuery } from '../openapi';
import { z } from 'zod';
import { Authenticated, CurrentUser } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.service';
import { ListPageQuery, RecommendationsDto, SimilarUserDto, toMovieDto } from '../schemas';
import { RecommendationService } from './recommendations.service';

@ApiTags('recomendação')
@Controller()
export class RecommendationsController {
  constructor(@Inject(RecommendationService) private readonly recs: RecommendationService) {}

  @Get('recommendations')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Recomendados pra você (sem login: populares)' })
  @ApiZodOk(RecommendationsDto)
  @ApiZodQuery(ListPageQuery)
  async recommendations(@Query({ schema: ListPageQuery }) query: ListPageQuery, @CurrentUser() user: AuthUser | null) {
    const result = await this.recs.recommend(user?.id ?? null, query);
    return { ...result, items: result.items.map((x) => ({ movie: toMovieDto(x.movie), score: x.score })) };
  }

  @Get('users/similar')
  @Authenticated()
  @ApiOperation({ summary: 'Usuários com gosto parecido com o seu' })
  @ApiZodOk(z.array(SimilarUserDto))
  @ApiZodQuery(ListPageQuery)
  similarUsers(@Query({ schema: ListPageQuery }) query: ListPageQuery, @CurrentUser() user: AuthUser) {
    return this.recs.similarUsers(user.id, query.limit, query.offset);
  }
}
