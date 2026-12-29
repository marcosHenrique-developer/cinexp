import { Controller, Delete, Get, HttpCode, Inject, Param, Put, Query } from '@nestjs/common';
import { ApiBadRequestResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Authenticated, CurrentUser } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.service';
import { ApiZodOk, ApiZodQuery } from '../openapi';
import { WallDto, WallQuery } from '../schemas';
import { SocialService } from './social.service';

/** Mesmo formato de `CoupleBody.username`. */
const UsernameParam = z
  .string()
  .trim()
  .regex(/^[a-z0-9_]{3,20}$/, 'use 3–20 caracteres: letras minúsculas, números e _');

const ApiUsernameParam = () =>
  ApiParam({ name: 'username', schema: { type: 'string', pattern: '^[a-z0-9_]{3,20}$', minLength: 3, maxLength: 20 } });

/** Mural público e seguir / deixar de seguir. */
@ApiTags('social')
@Controller('users')
export class UsersController {
  constructor(@Inject(SocialService) private readonly social: SocialService) {}

  @Get(':username')
  @ApiOperation({ summary: 'Mural público do usuário' })
  @ApiZodOk(WallDto)
  @ApiZodQuery(WallQuery)
  @ApiNotFoundResponse({ description: 'Usuário não encontrado' })
  @ApiUsernameParam()
  wall(
    @Param('username', { schema: UsernameParam }) username: string,
    @CurrentUser() user: AuthUser | null,
    @Query({ schema: WallQuery }) query: WallQuery,
  ) {
    return this.social.wall(username, user?.id ?? null, query);
  }

  @Put(':username/follow')
  @Authenticated()
  @HttpCode(204)
  @ApiOperation({ summary: 'Seguir usuário. Repetir a chamada não duplica.' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'não é possível seguir a si mesmo' })
  @ApiNotFoundResponse({ description: 'Usuário não encontrado' })
  @ApiUsernameParam()
  follow(@CurrentUser() user: AuthUser, @Param('username', { schema: UsernameParam }) username: string) {
    return this.social.follow(user.id, username);
  }

  @Delete(':username/follow')
  @Authenticated()
  @HttpCode(204)
  @ApiOperation({ summary: 'Deixar de seguir' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'não é possível seguir a si mesmo' })
  @ApiNotFoundResponse({ description: 'Usuário não encontrado' })
  @ApiUsernameParam()
  unfollow(@CurrentUser() user: AuthUser, @Param('username', { schema: UsernameParam }) username: string) {
    return this.social.unfollow(user.id, username);
  }
}
