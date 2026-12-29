import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { INVALID_TOKEN_MESSAGE } from './jwt-auth.guard.js';
import type { AuthenticatedRequest } from './types/jwt-payload.js';

/**
 * Exige o e-mail da conta confirmado. Use depois do JwtAuthGuard. A leitura é
 * feita no banco a cada requisição, então a confirmação vale na hora, sem novo
 * login.
 *
 * Só está onde a conta começa algo que envolve outras pessoas (publicar
 * anúncio, pedir avaliação e virar avaliador), ao salvar os dados pessoais,
 * que não mudam depois, e ao pedir o código do celular, que custa um SMS. Ler,
 * editar, pausar, cancelar,
 * responder pedidos e enviar laudo não têm o bloqueio: quem chega a essas
 * telas já precisou confirmar antes. Vale para o que foi criado sob este
 * bloqueio; o que uma conta sem confirmação criou antes dele segue utilizável.
 */
@Injectable()
export class VerifiedEmailGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) throw new UnauthorizedException(INVALID_TOKEN_MESSAGE);

    const user = await this.prisma.user.findUnique({
      where: { id: request.user.sub },
      select: { emailVerifiedAt: true },
    });
    if (!user) throw new UnauthorizedException(INVALID_TOKEN_MESSAGE);
    if (!user.emailVerifiedAt) {
      throw new ForbiddenException(
        withCode(
          ErrorCode.EMAIL_NOT_VERIFIED,
          'Confirme o seu e-mail para continuar.',
        ),
      );
    }
    return true;
  }
}
