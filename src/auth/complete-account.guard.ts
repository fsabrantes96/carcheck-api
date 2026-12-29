import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ACCOUNT_COMPLETE_SELECT,
  isAccountComplete,
} from './account-complete.js';
import { INVALID_TOKEN_MESSAGE } from './jwt-auth.guard.js';
import type { AuthenticatedRequest } from './types/jwt-payload.js';

/**
 * Exige a conta completa (CPF, data de nascimento e celular confirmado). Use
 * depois do VerifiedEmailGuard. A leitura é feita no banco a cada requisição,
 * então completar os dados vale na hora, sem novo login.
 *
 * Só está onde a conta começa algo que envolve outras pessoas: publicar
 * anúncio, pedir avaliação e criar perfil de avaliador. O que já existe segue
 * utilizável sem os dados.
 */
@Injectable()
export class CompleteAccountGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) throw new UnauthorizedException(INVALID_TOKEN_MESSAGE);

    const user = await this.prisma.user.findUnique({
      where: { id: request.user.sub },
      select: ACCOUNT_COMPLETE_SELECT,
    });
    if (!user) throw new UnauthorizedException(INVALID_TOKEN_MESSAGE);
    if (!isAccountComplete(user)) {
      throw new ForbiddenException(
        withCode(
          ErrorCode.ACCOUNT_INCOMPLETE,
          'Complete os seus dados para continuar.',
        ),
      );
    }
    return true;
  }
}
