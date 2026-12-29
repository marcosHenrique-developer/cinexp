import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Authenticated, CurrentUser } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.service';
import { ApiIdParam, ApiZodBody, ApiZodOk, ApiZodQuery } from '../openapi';
import { CommentBody, CommentDto, CommentListQuery, MovieId } from '../schemas';
import { SocialService } from './social.service';

/** Comentários de um filme. O restante de /movies fica no MoviesController. */
@ApiTags('social')
@Controller('movies')
export class MovieCommentsController {
  constructor(@Inject(SocialService) private readonly social: SocialService) {}

  @Get(':id/comments')
  @ApiOperation({ summary: 'Comentários do filme, do mais novo ao mais antigo' })
  @ApiZodOk(z.array(CommentDto))
  @ApiIdParam()
  @ApiZodQuery(CommentListQuery)
  comments(@Param('id', { schema: MovieId }) id: number, @Query({ schema: CommentListQuery }) query: CommentListQuery) {
    return this.social.listComments(id, query);
  }

  @Post(':id/comments')
  @Authenticated()
  @HttpCode(200)
  @ApiOperation({ summary: 'Comentar em um filme' })
  @ApiZodOk(CommentDto)
  @ApiNotFoundResponse({ description: 'Filme não encontrado' })
  @ApiIdParam()
  @ApiZodBody(CommentBody)
  add(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: MovieId }) id: number,
    @Body({ schema: CommentBody }) body: CommentBody,
  ) {
    return this.social.addComment(user.id, id, body.body);
  }
}
