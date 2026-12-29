import { Controller, Delete, Get, HttpCode, Inject, Param, Put, Query } from '@nestjs/common';
import { ApiNoContentResponse, ApiNotFoundResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Authenticated, CurrentUser } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.service';
import { ApiIdParam, ApiZodOk, ApiZodQuery } from '../openapi';
import { ListPageQuery, MovieDto, MovieId } from '../schemas';
import { SocialService } from './social.service';

const CommentId = z.uuid();

/** Watchlist e exclusão dos próprios comentários. */
@Authenticated()
@ApiTags('social')
@Controller('me')
export class SocialMeController {
  constructor(@Inject(SocialService) private readonly social: SocialService) {}

  @Get('watchlist')
  @ApiOperation({ summary: 'Filmes que quero assistir, do mais recente ao mais antigo' })
  @ApiZodOk(z.array(MovieDto))
  @ApiZodQuery(ListPageQuery)
  watchlist(@CurrentUser() user: AuthUser, @Query({ schema: ListPageQuery }) query: ListPageQuery) {
    return this.social.watchlist(user.id, query);
  }

  @Put('watchlist/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Adicionar filme à watchlist. Repetir a chamada não duplica.' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'Filme não encontrado' })
  @ApiIdParam()
  addWatchlist(@CurrentUser() user: AuthUser, @Param('id', { schema: MovieId }) id: number) {
    return this.social.addToWatchlist(user.id, id);
  }

  @Delete('watchlist/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Tirar filme da watchlist' })
  @ApiNoContentResponse()
  @ApiIdParam()
  removeWatchlist(@CurrentUser() user: AuthUser, @Param('id', { schema: MovieId }) id: number) {
    return this.social.removeFromWatchlist(user.id, id);
  }

  @Get('watched')
  @ApiOperation({ summary: 'Filmes que já assisti, do mais recente ao mais antigo' })
  @ApiZodOk(z.array(MovieDto))
  @ApiZodQuery(ListPageQuery)
  watched(@CurrentUser() user: AuthUser, @Query({ schema: ListPageQuery }) query: ListPageQuery) {
    return this.social.watched(user.id, query);
  }

  @Put('watched/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Marcar filme como assistido. Sai da watchlist se estava nela.' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'Filme não encontrado' })
  @ApiIdParam()
  markWatched(@CurrentUser() user: AuthUser, @Param('id', { schema: MovieId }) id: number) {
    return this.social.markWatched(user.id, id);
  }

  @Delete('watched/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Tirar filme da lista de assistidos' })
  @ApiNoContentResponse()
  @ApiIdParam()
  removeWatched(@CurrentUser() user: AuthUser, @Param('id', { schema: MovieId }) id: number) {
    return this.social.removeFromWatchlist(user.id, id);
  }

  @Delete('comments/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Apagar o próprio comentário' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'Comentário não encontrado' })
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  deleteComment(@CurrentUser() user: AuthUser, @Param('id', { schema: CommentId }) id: string) {
    return this.social.deleteComment(user.id, id);
  }
}
