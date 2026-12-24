import {
  BadRequestException,
  ConflictException,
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
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  LINK_REQUEST_DAILY_MAX,
  LINK_REQUEST_INTERVAL_MS,
  LINK_REQUEST_WINDOW_MS,
} from './account-links.constants.js';
import { hashLinkToken } from './link-token.js';

const KIND = 'EMAIL_VERIFICATION' as const;

const invalidLink = () =>
  new BadRequestException(
    withCode(ErrorCode.LINK_INVALID, 'Este link não vale mais. Peça um novo.'),
  );

const tooMany = (code: ErrorCode, message: string) =>
  new HttpException(withCode(code, message), HttpStatus.TOO_MANY_REQUESTS);

/**
 * Trava a linha do usuário até o fim da transação. É a primeira instrução do
 * pedido e da confirmação, na mesma ordem, para os dois não se travarem em
 * ciclo. FOR NO KEY UPDATE conflita consigo mesmo sem bloquear as checagens
 * de chave estrangeira.
 */
async function lockUser(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
}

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
      await this.assertCanRequest(tx, userId, now);

      const previous = { userId, kind: KIND, usedAt: null, revokedAt: null };
      // Os que ainda iam sair primeiro, antes de o filtro por revokedAt os
      // esconder.
      await tx.accountLink.updateMany({
        where: { ...previous, status: 'PENDING' },
        data: { revokedAt: now, status: 'SKIPPED' },
      });
      await tx.accountLink.updateMany({
        where: previous,
        data: { revokedAt: now },
      });
      await tx.accountLink.create({
        data: { kind: KIND, userId, createdAt: now, nextAttemptAt: now },
      });
    });
  }

  /**
   * Confirma o e-mail pelo código do link. Não abre sessão nem diz de quem é a
   * conta. Repetir com a conta já confirmada não é erro.
   */
  async confirmEmailVerification(token: string): Promise<void> {
    const tokenHash = hashLinkToken(token);
    const found = await this.prisma.accountLink.findFirst({
      where: { tokenHash, kind: KIND },
      select: { id: true, userId: true },
    });
    if (!found) throw invalidLink();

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
      if (
        link.usedAt !== null ||
        link.revokedAt !== null ||
        link.expiresAt === null ||
        link.expiresAt <= now
      ) {
        throw invalidLink();
      }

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

  /** Limites por conta: um por minuto e um máximo na janela de 24 horas. */
  private async assertCanRequest(
    tx: Prisma.TransactionClient,
    userId: string,
    now: Date,
  ): Promise<void> {
    const recent = await tx.accountLink.findMany({
      where: { userId, kind: KIND },
      orderBy: { createdAt: 'desc' },
      take: LINK_REQUEST_DAILY_MAX,
      select: { createdAt: true },
    });
    const ageOf = (link: { createdAt: Date }) =>
      now.getTime() - link.createdAt.getTime();

    const latest = recent.at(0);
    if (latest && ageOf(latest) < LINK_REQUEST_INTERVAL_MS) {
      throw tooMany(
        ErrorCode.LINK_REQUEST_TOO_SOON,
        'Você acabou de pedir um link. Espere um minuto e tente de novo.',
      );
    }
    const oldest = recent.at(LINK_REQUEST_DAILY_MAX - 1);
    if (oldest && ageOf(oldest) < LINK_REQUEST_WINDOW_MS) {
      throw tooMany(
        ErrorCode.LINK_REQUEST_DAILY_LIMIT,
        'Você já pediu links demais. Tente de novo mais tarde.',
      );
    }
  }
}
