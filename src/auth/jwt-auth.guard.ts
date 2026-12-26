import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { SESSION_COOKIE_CONFIG } from '../config/session-cookie-config.js';
import type { SessionCookieConfig } from '../config/session-cookie-config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { readCookie } from './session-cookie.js';
import type { AuthenticatedRequest, JwtPayload } from './types/jwt-payload.js';

/**
 * Token inválido, expirado, de uma conta que não existe mais ou anterior à
 * última troca de senha.
 */
export const INVALID_TOKEN_MESSAGE = 'Token inválido ou expirado';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    @Inject(SESSION_COOKIE_CONFIG)
    private readonly cookie: SessionCookieConfig,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = this.extractToken(request);

    if (!token) throw new UnauthorizedException('Token não informado');

    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException(INVALID_TOKEN_MESSAGE);
    }

    // Fora do try: uma falha do banco é um 500, não um 401.
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { sessionVersion: true },
    });
    if (!user || (payload.ver ?? 0) !== user.sessionVersion) {
      throw new UnauthorizedException(INVALID_TOKEN_MESSAGE);
    }
    request.user = payload;
    return true;
  }

  /**
   * Com o header Authorization presente, só ele vale (mesmo inválido ou de
   * outro esquema, não cai para o cookie). Sem ele, o cookie de sessão.
   */
  private extractToken(request: Request): string | undefined {
    const { authorization, cookie } = request.headers;
    if (authorization === undefined) {
      return readCookie(cookie, this.cookie.name);
    }
    const [type, token] = authorization.split(' ');
    return type === 'Bearer' ? token : undefined;
  }
}
