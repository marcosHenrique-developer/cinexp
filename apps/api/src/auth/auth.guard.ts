import {
  applyDecorators,
  createParamDecorator,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiBearerAuth, ApiUnauthorizedResponse } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { AuthService, type AuthUser } from './auth.service';

const REQUIRE_AUTH = 'cinex:require-auth';

type RequestWithUser = FastifyRequest & { user?: AuthUser | null };

/**
 * Guard global: identifica o usuário em TODA requisição (login é opcional nas rotas
 * públicas, como /recommendations) e bloqueia as marcadas com @Authenticated().
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<RequestWithUser>();
    req.user = await this.auth.identify(req.headers);
    const required = this.reflector.getAllAndOverride<boolean>(REQUIRE_AUTH, [ctx.getHandler(), ctx.getClass()]);
    if (required && !req.user) throw new UnauthorizedException('Login necessário');
    return true;
  }
}

/** Exige login na rota ou no controller inteiro. */
export const Authenticated = () =>
  applyDecorators(SetMetadata(REQUIRE_AUTH, true), ApiBearerAuth(), ApiUnauthorizedResponse({ description: 'Login necessário' }));

/** Usuário logado (ou null em rota pública sem login). */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<RequestWithUser>().user ?? null,
);
