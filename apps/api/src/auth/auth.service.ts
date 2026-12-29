import { profiles, type Db } from '@cinex/db';
import { BadRequestException, Inject, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import type { Env } from '../env';
import { DB, ENV } from '../tokens';

/**
 * Autenticação: quem faz login é o Supabase (no app). A API só confere o JWT que o
 * app manda em `Authorization: Bearer <token>`, usando as chaves públicas do projeto
 * (JWKS). Nenhum segredo do Supabase fica na API.
 */

export interface AuthUser {
  id: string;
  email?: string;
}

export type TokenVerifier = (token: string) => Promise<JWTPayload>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USERNAME = /^[a-z0-9_]{3,20}$/;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly knownProfiles = new Set<string>();
  readonly devMode: boolean;
  private verifier: TokenVerifier | null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) env: Env,
  ) {
    this.devMode = env.AUTH_DEV_MODE && env.NODE_ENV !== 'production';
    this.verifier = env.SUPABASE_URL ? supabaseVerifier(env.SUPABASE_URL) : null;
    if (this.devMode) this.logger.warn('AUTH_DEV_MODE ligado: header x-dev-user-id aceito (só desenvolvimento)');
    if (!this.verifier) this.logger.warn('SUPABASE_URL vazio: tokens Bearer serão recusados');
  }

  /** Pra testes. */
  useVerifier(verifier: TokenVerifier) {
    this.verifier = verifier;
  }

  /**
   * Descobre o usuário a partir dos headers. Sem credencial: null (rotas públicas seguem).
   * Credencial presente mas inválida: 401.
   */
  async identify(headers: Record<string, string | string[] | undefined>): Promise<AuthUser | null> {
    const authorization = headers.authorization;
    if (typeof authorization === 'string' && authorization.startsWith('Bearer ')) {
      if (!this.verifier) throw new UnauthorizedException('Auth não configurada: defina SUPABASE_URL');
      let payload: JWTPayload;
      try {
        payload = await this.verifier(authorization.slice(7));
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'falha ao verificar';
        this.logger.warn(`JWT do Supabase recusado: ${reason}`);
        throw new UnauthorizedException('Token inválido ou expirado');
      }
      if (!payload.sub) throw new UnauthorizedException('Token sem usuário');
      const user = { id: payload.sub, email: str(payload.email) };
      await this.ensureProfile(user.id, payload);
      return user;
    }

    const devId = headers['x-dev-user-id'];
    if (this.devMode && typeof devId === 'string') {
      if (!UUID.test(devId)) throw new BadRequestException('x-dev-user-id precisa ser um UUID');
      const user = { id: devId.toLowerCase() };
      await this.ensureProfile(user.id);
      return user;
    }
    return null;
  }

  /**
   * Primeiro acesso: cria `profiles` com o mesmo id do Supabase.
   * O username do cadastro vem em `user_metadata` e entra nessa linha, não numa coluna do Auth.
   */
  private async ensureProfile(id: string, payload?: JWTPayload) {
    if (this.knownProfiles.has(id)) return;
    const meta = (payload?.user_metadata ?? {}) as Record<string, unknown>;
    const username = usernameOf(meta);
    const displayName = str(meta.full_name) ?? str(meta.name) ?? null;
    const avatarUrl = str(meta.avatar_url) ?? null;
    try {
      await this.db
        .insert(profiles)
        .values({ id, username, displayName, avatarUrl })
        .onConflictDoUpdate({
          target: profiles.id,
          set: {
            username: sql`coalesce(${profiles.username}, excluded.username)`,
            displayName: sql`coalesce(${profiles.displayName}, excluded.display_name)`,
            avatarUrl: sql`coalesce(${profiles.avatarUrl}, excluded.avatar_url)`,
          },
        });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      await this.db.insert(profiles).values({ id, displayName, avatarUrl }).onConflictDoNothing({ target: profiles.id });
    }
    this.knownProfiles.add(id);
  }
}

function supabaseVerifier(supabaseUrl: string): TokenVerifier {
  const base = supabaseUrl.replace(/\/$/, '');
  const jwks = createRemoteJWKSet(new URL(`${base}/auth/v1/.well-known/jwks.json`));
  return async (token) =>
    (await jwtVerify(token, jwks, { issuer: `${base}/auth/v1`, audience: 'authenticated' })).payload;
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined;
}

function usernameOf(meta: Record<string, unknown>) {
  const value = str(meta.username)?.trim();
  return value && USERNAME.test(value) ? value : null;
}

function isUniqueViolation(err: unknown) {
  const cause = err as { code?: string; cause?: { code?: string } };
  return cause?.code === '23505' || cause?.cause?.code === '23505';
}
