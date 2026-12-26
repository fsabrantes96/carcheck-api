import { Inject, Injectable, Logger } from '@nestjs/common';
import { EMAIL_CONFIG } from '../config/email-config.js';
import type { EmailConfig } from '../config/email-config.js';
import {
  BATCH_SIZE,
  errorCodeOf,
  LEASE_MINUTES,
  minutesAfter,
  RETRY_DELAYS_MINUTES,
} from '../email/email-common.js';
import { EMAIL_SENDER } from '../email/email-sender.js';
import type { EmailSender } from '../email/email-sender.js';
import type { AccountLinkKind } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  buildEmailVerificationEmail,
  buildPasswordResetEmail,
} from './account-link-emails.js';
import {
  LINK_MAX_QUEUE_AGE_MS,
  linkValidityMs,
} from './account-links.constants.js';
import { generateLinkToken, hashLinkToken } from './link-token.js';

/** O link reservado por esta execução. */
interface Claim {
  id: string;
  kind: AccountLinkKind;
  /** Já com a tentativa desta reserva. */
  attempts: number;
}

type EnabledConfig = Extract<EmailConfig, { enabled: true }>;

/** O que muda de um tipo de link para outro. */
interface KindRules {
  build: typeof buildEmailVerificationEmail;
  /** Falso quando o link já não serve para aquela conta. */
  stillValid: (user: { emailVerifiedAt: Date | null }) => boolean;
}

/**
 * Um kind novo sem entrada aqui não compila. A reserva só pega os daqui: num
 * deploy gradual, um tipo que esta versão não conhece fica na fila.
 */
const KINDS: Record<AccountLinkKind, KindRules> = {
  EMAIL_VERIFICATION: {
    build: buildEmailVerificationEmail,
    stillValid: (user) => user.emailVerifiedAt === null,
  },
  PASSWORD_RESET: {
    build: buildPasswordResetEmail,
    // Sai com o e-mail confirmado ou não; o link revogado ou usado já é pulado.
    stillValid: () => true,
  },
};

/**
 * Envia os links da conta, no molde do EmailDispatchService. Quem agenda é o
 * AccountLinkDispatchCron. Os logs levam só o id do link, o kind e o código do
 * erro: nunca o código do link nem o endereço.
 */
@Injectable()
export class AccountLinkDispatchService {
  private readonly logger = new Logger(AccountLinkDispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_CONFIG) private readonly config: EmailConfig,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
  ) {}

  /**
   * Reserva um lote vencido e envia um a um, fora de transação. Com o envio
   * desligado, não toca na fila.
   *
   * @returns quantos e-mails foram enviados
   */
  async dispatchDue(now: Date): Promise<number> {
    const config = this.config;
    if (!config.enabled) return 0;

    let sent = 0;
    for (const claim of await this.claim(now)) {
      try {
        if (await this.deliver(claim, now, config)) sent += 1;
      } catch (error) {
        // Fica PENDING, e volta quando a reserva vencer.
        this.logger.warn(
          `Falha ao processar o link ${claim.id} (${claim.kind}): ${errorCodeOf(error)}`,
        );
      }
    }
    return sent;
  }

  /**
   * Numa transação curta, trava os vencidos (pulando os que outra instância já
   * travou), soma a tentativa e adia o próximo envio.
   */
  private claim(now: Date): Promise<Claim[]> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Claim[]>`
        SELECT "id", "kind"::text AS "kind", "attempts"
        FROM "AccountLink"
        WHERE "status" = 'PENDING'
          AND "nextAttemptAt" <= ${now.toISOString()}::timestamptz
          AND "kind"::text = ANY(${Object.keys(KINDS)})
        ORDER BY "nextAttemptAt", "id"
        LIMIT ${BATCH_SIZE}
        FOR UPDATE SKIP LOCKED`;
      if (rows.length === 0) return [];
      await tx.accountLink.updateMany({
        where: { id: { in: rows.map((row) => row.id) } },
        data: {
          attempts: { increment: 1 },
          nextAttemptAt: minutesAfter(now, LEASE_MINUTES),
        },
      });
      return rows.map((row) => ({ ...row, attempts: row.attempts + 1 }));
    });
  }

  /** Envia o link, se ele ainda for desta execução e ainda valer. */
  private async deliver(
    claim: Claim,
    now: Date,
    config: EnabledConfig,
  ): Promise<boolean> {
    const link = await this.prisma.accountLink.findUnique({
      where: { id: claim.id },
      select: {
        status: true,
        attempts: true,
        createdAt: true,
        revokedAt: true,
        usedAt: true,
        user: { select: { email: true, emailVerifiedAt: true } },
      },
    });
    // Um lote lento pode passar da reserva: se outra instância reservou de
    // novo, o link é dela.
    if (link?.status !== 'PENDING' || link.attempts !== claim.attempts) {
      return false;
    }
    const stillClaimed = {
      id: claim.id,
      status: 'PENDING' as const,
      attempts: claim.attempts,
    };

    const rules = KINDS[claim.kind];
    if (
      link.revokedAt !== null ||
      // Usado e ainda PENDING: a mensagem saiu, mas a resposta se perdeu.
      Boolean(link.usedAt) ||
      !rules.stillValid(link.user) ||
      now.getTime() - link.createdAt.getTime() >
        LINK_MAX_QUEUE_AGE_MS[claim.kind]
    ) {
      await this.prisma.accountLink.updateMany({
        where: stillClaimed,
        data: { status: 'SKIPPED' },
      });
      return false;
    }

    // O código nasce aqui, porque o banco só guarda o hash: cada tentativa
    // leva um código novo, e o anterior deixa de valer.
    const token = generateLinkToken();
    const { count } = await this.prisma.accountLink.updateMany({
      where: { ...stillClaimed, revokedAt: null, usedAt: null },
      data: {
        tokenHash: hashLinkToken(token),
        expiresAt: new Date(now.getTime() + linkValidityMs(claim.kind)),
      },
    });
    // Sem o hash gravado, o link enviado não funcionaria.
    if (count === 0) return false;

    try {
      await this.sender.send({
        // O id vira o Message-ID. Leva a tentativa porque cada uma tem um
        // código diferente: com o mesmo Message-ID, o programa de e-mail
        // poderia esconder justamente a mensagem com o link que vale.
        id: `${claim.id}-${claim.attempts}`,
        to: link.user.email,
        ...rules.build({
          webBaseUrl: config.webBaseUrl,
          token,
        }),
      });
    } catch (error) {
      await this.registerFailure(claim, now, error);
      return false;
    }

    // Só a reserva desta execução: se outra reservou de novo, o código dela
    // vale mais que este, e a linha tem de continuar na fila.
    const sentRow = { sentAt: now, lastError: null };
    await this.prisma.accountLink.updateMany({
      where: stillClaimed,
      data: { ...sentRow, status: 'SENT' },
    });
    // O link trocado durante o envio continua SKIPPED, mas o e-mail saiu.
    await this.prisma.accountLink.updateMany({
      where: { id: claim.id, status: 'SKIPPED', attempts: claim.attempts },
      data: sentRow,
    });
    return true;
  }

  private async registerFailure(
    { id, kind, attempts }: Claim,
    now: Date,
    error: unknown,
  ): Promise<void> {
    const code = errorCodeOf(error);
    const delay: number | undefined = RETRY_DELAYS_MINUTES[attempts - 1];
    await this.prisma.accountLink.updateMany({
      where: { id, status: 'PENDING', attempts },
      data:
        delay === undefined
          ? { status: 'FAILED', lastError: code }
          : { nextAttemptAt: minutesAfter(now, delay), lastError: code },
    });
    if (delay === undefined) {
      this.logger.error(
        `Link ${id} (${kind}) não enviado depois de ${attempts} tentativas: ${code}`,
      );
    } else {
      this.logger.warn(
        `Link ${id} (${kind}) não enviado (tentativa ${attempts}): ${code}`,
      );
    }
  }
}
