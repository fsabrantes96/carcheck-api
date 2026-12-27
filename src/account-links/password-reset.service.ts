import { Inject, Injectable } from '@nestjs/common';
import { hashPassword } from '../auth/password-hash.js';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { lockUser } from '../common/prisma/lock-user.js';
import { enqueueEmail } from '../email/email-queue.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  invalidLink,
  isLinkUsable,
  linkRequestLimit,
  revokeUnusedLinks,
} from './account-link-common.js';
import { hashLinkToken } from './link-token.js';

const KIND = 'PASSWORD_RESET' as const;

/** Pedido e uso do link da senha esquecida. */
@Injectable()
export class PasswordResetService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Põe um link na fila quando o e-mail tem conta, confirmada ou não. Nunca
   * diz se a conta existe: sem conta ou acima do limite, termina do mesmo
   * jeito, sem erro.
   *
   * Os links anteriores não são revogados: quem sabe o e-mail pode pedir, e
   * um terceiro invalidaria o link que o dono acabou de receber.
   */
  async request(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (!user) return;

    await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, user.id);
      // Lida depois do lock, como no pedido de confirmação.
      const now = this.clock.now();
      if (await linkRequestLimit(tx, user.id, KIND, now)) return;
      await tx.accountLink.create({
        data: {
          kind: KIND,
          userId: user.id,
          createdAt: now,
          nextAttemptAt: now,
        },
      });
    });
  }

  /**
   * Troca a senha pelo código do link, derruba os logins abertos e põe na fila
   * o aviso à conta. Não abre sessão nem diz de quem é a conta.
   */
  async reset(token: string, password: string): Promise<void> {
    const tokenHash = hashLinkToken(token);
    const select = {
      id: true,
      userId: true,
      usedAt: true,
      revokedAt: true,
      expiresAt: true,
    } as const;
    const found = await this.prisma.accountLink.findFirst({
      where: { tokenHash, kind: KIND },
      select,
    });
    // Conferido antes do bcrypt: um código inventado não gasta processamento.
    if (!found || !isLinkUsable(found, this.clock.now())) throw invalidLink();

    // Fora da transação: o bcrypt é lento e seguraria o lock.
    const passwordHash = await hashPassword(password);

    await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, found.userId);
      // Relido depois do lock: outra troca pode ter usado ou revogado o link.
      const link = await tx.accountLink.findFirst({
        where: { id: found.id, tokenHash, kind: KIND },
        select: { ...select, user: { select: { emailVerifiedAt: true } } },
      });
      const now = this.clock.now();
      if (!link || !isLinkUsable(link, now)) throw invalidLink();

      // O envio não trava o usuário: o filtro pelo hash cobre uma troca do
      // código entre a leitura e a gravação.
      const { count } = await tx.accountLink.updateMany({
        where: { id: found.id, tokenHash },
        data: { usedAt: now },
      });
      if (count === 0) throw invalidLink();
      await tx.user.update({
        where: { id: found.userId },
        data: {
          passwordHash,
          sessionVersion: { increment: 1 },
          // O link prova que a pessoa lê aquele e-mail.
          ...(link.user.emailVerifiedAt === null && { emailVerifiedAt: now }),
        },
      });
      await revokeUnusedLinks(tx, found.userId, KIND, now);
      // Na mesma transação: sem o aviso na fila, a troca não vale.
      await enqueueEmail(
        tx,
        { kind: 'PASSWORD_CHANGED', userId: found.userId },
        now,
      );
    });
  }
}
