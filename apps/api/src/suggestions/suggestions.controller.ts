import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiNotFoundResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Authenticated, CurrentUser } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.service';
import { ApiZodBody, ApiZodOk, ApiZodQuery } from '../openapi';
import {
  ListPageQuery,
  SendSuggestionBody,
  SuggestionDto,
  SuggestionIdeasDto,
  SuggestionInboxDto,
} from '../schemas';
import { SuggestionsService } from './suggestions.service';

const Username = z
  .string()
  .trim()
  .regex(/^[a-z0-9_]{3,20}$/, 'use 3–20 caracteres: letras minúsculas, números e _');

const SuggestionId = z.string().uuid();

const UsernameParam = () =>
  ApiParam({ name: 'username', schema: { type: 'string', pattern: '^[a-z0-9_]{3,20}$' } });

/**
 * Rotas em `/users`. Outro controller pode usar o mesmo prefixo, desde que o caminho mude.
 */
@ApiTags('sugestões')
@Authenticated()
@Controller('users')
export class SuggestionsController {
  constructor(@Inject(SuggestionsService) private readonly suggestions: SuggestionsService) {}

  @Post(':username/suggestions')
  @ApiOperation({ summary: 'Envia um filme para outra pessoa' })
  @ApiZodOk(SuggestionDto)
  @ApiZodBody(SendSuggestionBody)
  @ApiNotFoundResponse({ description: 'usuário ou filme não encontrado' })
  @ApiBadRequestResponse({ description: 'não é possível sugerir para si mesmo' })
  @UsernameParam()
  send(
    @CurrentUser() user: AuthUser,
    @Param('username', { schema: Username }) username: string,
    @Body({ schema: SendSuggestionBody }) body: SendSuggestionBody,
  ) {
    return this.suggestions.send(user.id, username, body.movieId);
  }

  @Get(':username/suggestion-ideas')
  @ApiOperation({ summary: 'Filmes que você pode sugerir para essa pessoa' })
  @ApiZodOk(SuggestionIdeasDto)
  @ApiZodQuery(ListPageQuery)
  @ApiNotFoundResponse({ description: 'usuário não encontrado' })
  @UsernameParam()
  async ideas(
    @CurrentUser() user: AuthUser,
    @Param('username', { schema: Username }) username: string,
    @Query({ schema: ListPageQuery }) query: ListPageQuery,
  ) {
    const movies = await this.suggestions.ideas(user.id, username, query);
    return { movies };
  }
}

/** Caixa da pessoa logada: o que recebeu e os rascunhos do Cinex. */
@ApiTags('sugestões')
@Authenticated()
@Controller('me')
export class MeSuggestionsController {
  constructor(@Inject(SuggestionsService) private readonly suggestions: SuggestionsService) {}

  @Get('suggestions')
  @ApiOperation({ summary: 'Sugestões recebidas e rascunhos para reenviar' })
  @ApiZodOk(SuggestionInboxDto)
  @ApiZodQuery(ListPageQuery)
  inbox(@CurrentUser() user: AuthUser, @Query({ schema: ListPageQuery }) query: ListPageQuery) {
    return this.suggestions.inbox(user.id, query);
  }

  @Post('suggestions/:id/send')
  @HttpCode(200)
  @ApiOperation({ summary: 'Envia um rascunho que o Cinex propôs' })
  @ApiZodOk(SuggestionDto)
  @ApiNotFoundResponse({ description: 'rascunho não encontrado' })
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  forward(@CurrentUser() user: AuthUser, @Param('id', { schema: SuggestionId }) id: string) {
    return this.suggestions.forward(user.id, id);
  }
}
