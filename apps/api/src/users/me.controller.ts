import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiConflictResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiIdParam, ApiZodBody, ApiZodOk, ApiZodQuery } from '../openapi';
import { z } from 'zod';
import { Authenticated, CurrentUser } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.service';
import { CoupleBody, ListPageQuery, MovieDto, MovieId, ProfileDto, RatingBody, TasteBody, UpdateProfileBody } from '../schemas';
import { UsersService } from './users.service';

/** Tudo do usuário logado: perfil, favoritos e notas. */
@Authenticated()
@Controller('me')
export class MeController {
  constructor(@Inject(UsersService) private readonly users: UsersService) {}

  @Get()
  @ApiTags('perfil')
  @ApiZodOk(ProfileDto)
  profile(@CurrentUser() user: AuthUser) {
    return this.users.profile(user.id);
  }

  @Patch()
  @ApiTags('perfil')
  @ApiZodOk(ProfileDto)
  @ApiConflictResponse({ description: 'username em uso' })
  @ApiZodBody(UpdateProfileBody)
  update(@CurrentUser() user: AuthUser, @Body({ schema: UpdateProfileBody }) body: UpdateProfileBody) {
    return this.users.updateProfile(user.id, body);
  }

  @Put('taste')
  @ApiTags('perfil')
  @ApiOperation({ summary: 'Gêneros e filmes favoritos (perfil e tela de boas-vindas)' })
  @ApiZodOk(ProfileDto)
  @ApiNotFoundResponse({ description: 'Filme não encontrado' })
  @ApiZodBody(TasteBody)
  taste(@CurrentUser() user: AuthUser, @Body({ schema: TasteBody }) body: TasteBody) {
    return this.users.setTaste(user.id, body);
  }

  // ---------------- Casal ----------------

  @Put('couple')
  @ApiTags('casal')
  @ApiOperation({ summary: 'Convida um par pelo username. Convite cruzado ativa o casal.' })
  @ApiZodOk(ProfileDto)
  @ApiConflictResponse({ description: 'você ou a outra pessoa já tem um par' })
  @ApiNotFoundResponse({ description: 'username não encontrado' })
  @ApiZodBody(CoupleBody)
  couple(@CurrentUser() user: AuthUser, @Body({ schema: CoupleBody }) body: CoupleBody) {
    return this.users.linkCouple(user.id, body);
  }

  @Post('couple/accept')
  @HttpCode(200)
  @ApiTags('casal')
  @ApiOperation({ summary: 'Aceita o convite de casal' })
  @ApiZodOk(ProfileDto)
  @ApiNotFoundResponse({ description: 'nenhum convite pendente' })
  acceptCouple(@CurrentUser() user: AuthUser) {
    return this.users.acceptCouple(user.id);
  }

  @Delete('couple')
  @HttpCode(204)
  @ApiTags('casal')
  @ApiOperation({ summary: 'Desfaz o casal' })
  @ApiNoContentResponse()
  unlinkCouple(@CurrentUser() user: AuthUser) {
    return this.users.unlinkCouple(user.id);
  }

  // ---------------- Favoritos ----------------

  @Get('favorites')
  @ApiTags('favoritos')
  @ApiOperation({ summary: 'Favoritos, do mais recente ao mais antigo' })
  @ApiZodOk(z.array(MovieDto))
  @ApiZodQuery(ListPageQuery)
  favorites(@CurrentUser() user: AuthUser, @Query({ schema: ListPageQuery }) query: ListPageQuery) {
    return this.users.favorites(user.id, query);
  }

  @Put('favorites/:id')
  @HttpCode(204)
  @ApiTags('favoritos')
  @ApiNoContentResponse()
  @ApiIdParam()
  addFavorite(@CurrentUser() user: AuthUser, @Param('id', { schema: MovieId }) id: number) {
    return this.users.addFavorite(user.id, id);
  }

  @Delete('favorites/:id')
  @HttpCode(204)
  @ApiTags('favoritos')
  @ApiNoContentResponse()
  @ApiIdParam()
  removeFavorite(@CurrentUser() user: AuthUser, @Param('id', { schema: MovieId }) id: number) {
    return this.users.removeFavorite(user.id, id);
  }

  // ---------------- Notas ----------------

  @Get('ratings')
  @ApiTags('notas')
  @ApiOperation({ summary: 'Notas, da atualização mais recente à mais antiga' })
  @ApiZodOk(z.array(z.object({ movie: MovieDto, score: z.number() })))
  @ApiZodQuery(ListPageQuery)
  ratings(@CurrentUser() user: AuthUser, @Query({ schema: ListPageQuery }) query: ListPageQuery) {
    return this.users.ratings(user.id, query);
  }

  @Put('ratings/:id')
  @HttpCode(204)
  @ApiTags('notas')
  @ApiNoContentResponse()
  @ApiIdParam()
  @ApiZodBody(RatingBody)
  rate(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: MovieId }) id: number,
    @Body({ schema: RatingBody }) body: RatingBody,
  ) {
    return this.users.rate(user.id, id, body);
  }

  @Delete('ratings/:id')
  @HttpCode(204)
  @ApiTags('notas')
  @ApiNoContentResponse()
  @ApiIdParam()
  removeRating(@CurrentUser() user: AuthUser, @Param('id', { schema: MovieId }) id: number) {
    return this.users.removeRating(user.id, id);
  }
}
