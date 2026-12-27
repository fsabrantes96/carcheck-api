import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { INVALID_TOKEN_MESSAGE } from '../auth/jwt-auth.guard.js';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import { lockUser } from '../common/prisma/lock-user.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  invalidLink,
  isLinkUsable,
  linkRequestLimit,
  revokeUnusedLinks,
} from './account-link-common.js';
import { hashLinkToken } from './link-token.js';

const KIND = 'EMAIL_VERIFICATION' as const;

const tooMany = (code: ErrorCode, message: string) =>
  new HttpException(withCode(code, message), HttpStatus.TOO_MANY_REQUESTS);

/** O 429 de cada limite por conta. */
const LIMIT_ERRORS = {
  TOO_SOON: () =>
    tooMany(
      ErrorCode.LINK_REQUEST_TOO_SOON,
      'Você acabou de pedir um link. Espere um minuto e tente de novo.',
    ),
  DAILY: () =>
    tooMany(
      ErrorCode.LINK_REQUEST_DAILY_LIMIT,
      'Você já pediu links demais. Tente de novo mais tarde.',
    ),
};

/** Pedido e confirmação dos links da conta. */
@Injectable()
export class AccountLinksService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Pede um link novo de confirmação de e-mail e invalida os anteriores. */
  async requestEmailVerification(userId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, userId);
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { emailVerifiedAt: true },
      });
      if (!user) {
        throw new UnauthorizedException(
          withCode(ErrorCode.UNAUTHENTICATED, INVALID_TOKEN_MESSAGE),
        );
      }
      if (user.emailVerifiedAt !== null) {
        throw new ConflictException(
          withCode(
            ErrorCode.EMAIL_ALREADY_VERIFIED,
            'Seu e-mail já está confirmado',
          ),
        );
      }

      // Lida depois do lock: um pedido que esperou na fila mede o intervalo
      // com a hora em que de fato roda.
      const now = this.clock.now();
      const limit = await linkRequestLimit(tx, userId, KIND, now);
      if (limit) throw LIMIT_ERRORS[limit]();

      await revokeUnusedLinks(tx, userId, KIND, now);
      await tx.accountLink.create({
        data: { kind: KIND, userId, createdAt: now, nextAttemptAt: now },
      });
    });
  }

  /**
   * Confirma o e-mail pelo código do link, só para quem está logado na conta
   * dona dele. Não abre sessão nem diz de quem é a conta. Repetir com a conta
   * já confirmada não é erro.
   */
  async confirmEmailVerification(
    token: string,
    accountId: string,
  ): Promise<void> {
    const tokenHash = hashLinkToken(token);
    const found = await this.prisma.accountLink.findFirst({
      where: { tokenHash, kind: KIND },
      select: { id: true, userId: true },
    });
    if (!found) throw invalidLink();
    // Antes de qualquer outra conferência: com o link de outra conta, a
    // resposta não muda se ele venceu ou se ela já está confirmada.
    if (found.userId !== accountId) {
      throw new ForbiddenException(
        withCode(
          ErrorCode.LINK_FROM_ANOTHER_ACCOUNT,
          'Este link é de outra conta. Entre com ela para confirmar.',
        ),
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, found.userId);
      // Relido depois do lock: o link pode ter sido revogado, ou o código
      // trocado por uma nova tentativa de envio.
      const link = await tx.accountLink.findFirst({
        where: { id: found.id, tokenHash, kind: KIND },
        select: {
          usedAt: true,
          revokedAt: true,
          expiresAt: true,
          user: { select: { emailVerifiedAt: true } },
        },
      });
      if (!link) throw invalidLink();
      if (link.user.emailVerifiedAt !== null) return;

      const now = this.clock.now();
      if (!isLinkUsable(link, now)) throw invalidLink();

      // O envio não trava o usuário: o filtro pelo hash cobre uma troca do
      // código entre a leitura e a gravação.
      const { count } = await tx.accountLink.updateMany({
        where: { id: found.id, tokenHash },
        data: { usedAt: now },
      });
      if (count === 0) throw invalidLink();
      await tx.user.update({
        where: { id: found.userId },
        data: { emailVerifiedAt: now },
      });
    });
  }
}
