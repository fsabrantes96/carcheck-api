import { Inject, Injectable, Logger } from '@nestjs/common';
import { isDue } from '../appointments/appointment-deadlines.js';
import { participantOf } from '../appointments/appointments.state-machine.js';
import { EMAIL_CONFIG } from '../config/email-config.js';
import type { EmailConfig } from '../config/email-config.js';
import type {
  AppointmentStatus,
  EmailKind,
  Prisma,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { buildPasswordChangedEmail } from './account-emails.js';
import { buildAppointmentEmail } from './appointment-emails.js';
import {
  BATCH_SIZE,
  errorCodeOf,
  LEASE_MINUTES,
  minutesAfter,
  RETRY_DELAYS_MINUTES,
} from './email-common.js';
import type { EmailContent } from './email-content.js';
import type { AppointmentEmailKind } from './email-queue.js';
import {
  buildInspectorProfilePendingEmail,
  buildInspectorProfileVerifiedEmail,
} from './inspector-emails.js';
import { EMAIL_SENDER } from './email-sender.js';
import type { EmailSender } from './email-sender.js';

export { errorCodeOf };

/** Um aviso mais velho que isto já não serve. */
const MAX_AGE_MS = 48 * 60 * 60_000;

/** O que do agendamento diz se um aviso ainda vale. */
interface NoticeSubject {
  status: AppointmentStatus;
  startsAt: Date;
  expiresAt: Date | null;
}

type Validity = (appointment: NoticeSubject, now: Date) => boolean;

/** Pedido que ainda espera a resposta, dentro do prazo. */
const awaitingAnswer =
  (pending: AppointmentStatus): Validity =>
  ({ status, expiresAt }, now) =>
    status === pending && expiresAt !== null && !isDue(status, expiresAt, now);

/** Avaliação confirmada que ainda não começou. */
const upcoming: Validity = ({ status, startsAt }, now) =>
  status === 'ACCEPTED' && startsAt > now;

/** Quando o aviso ainda vale; um kind novo não compila sem a regra dele. */
const STILL_VALID: Record<AppointmentEmailKind, Validity> = {
  SELLER_REQUEST_PENDING: awaitingAnswer('AWAITING_SELLER'),
  INSPECTOR_REQUEST_PENDING: awaitingAnswer('REQUESTED'),
  APPOINTMENT_CONFIRMED: upcoming,
  APPOINTMENT_DECLINED: ({ status }) => status === 'DECLINED',
  REPORT_READY: ({ status }) => status === 'COMPLETED',
  REQUEST_APPROVED: awaitingAnswer('REQUESTED'),
  APPOINTMENT_CANCELLED: ({ status }) => status === 'CANCELLED',
  APPOINTMENT_EXPIRED: ({ status }) => status === 'EXPIRED',
  APPOINTMENT_REMINDER: upcoming,
};

/** O que do agendamento vai para o aviso, e o que diz se ele ainda vale. */
const APPOINTMENT_SELECT = {
  id: true,
  buyerId: true,
  sellerId: true,
  inspectorUserId: true,
  endedBy: true,
  sellerAcceptedAt: true,
  status: true,
  startsAt: true,
  expiresAt: true,
  meetingNeighborhood: true,
  meetingCity: true,
  listing: { select: { title: true } },
} satisfies Prisma.AppointmentSelect;

/** A mensagem relida na hora do envio. */
interface Notice {
  userId: string;
  createdAt: Date;
  user: { inspectorProfile: { verified: boolean } | null };
  appointment: Prisma.AppointmentGetPayload<{
    select: typeof APPOINTMENT_SELECT;
  }> | null;
}

/**
 * O e-mail da mensagem, ou null quando o aviso não vale mais. Os avisos da
 * conta e do perfil de avaliador não têm regra de agendamento.
 */
function contentOf(
  kind: EmailKind,
  { userId, createdAt, user, appointment }: Notice,
  now: Date,
  webBaseUrl: string,
): EmailContent | null {
  if (kind === 'PASSWORD_CHANGED') {
    return buildPasswordChangedEmail({ changedAt: createdAt, webBaseUrl });
  }
  // Sai mesmo que outro administrador já tenha conferido o perfil.
  if (kind === 'INSPECTOR_PROFILE_PENDING') {
    return buildInspectorProfilePendingEmail({ webBaseUrl });
  }
  // A verificação pode ter sido tirada antes do envio.
  if (kind === 'INSPECTOR_PROFILE_VERIFIED') {
    return user.inspectorProfile?.verified
      ? buildInspectorProfileVerifiedEmail({ webBaseUrl })
      : null;
  }
  // O CHECK exige o agendamento nos outros avisos.
  if (!appointment) return null;
  const recipient = participantOf(appointment, userId);
  if (!STILL_VALID[kind](appointment, now) || recipient === null) return null;
  return buildAppointmentEmail(kind, {
    appointmentId: appointment.id,
    recipient,
    endedBy: appointment.endedBy,
    sellerAcceptedAt: appointment.sellerAcceptedAt,
    title: appointment.listing.title,
    startsAt: appointment.startsAt,
    expiresAt: appointment.expiresAt,
    neighborhood: appointment.meetingNeighborhood,
    city: appointment.meetingCity,
    webBaseUrl,
  });
}

/** A mensagem reservada por esta execução. */
interface Claim {
  id: string;
  kind: EmailKind;
  /** Já com a tentativa desta reserva. */
  attempts: number;
}

type EnabledConfig = Extract<EmailConfig, { enabled: true }>;

/**
 * Envia a fila de e-mails. Quem agenda a execução é o EmailDispatchCron. Os
 * logs levam só o id da mensagem, o kind e o código do erro.
 */
@Injectable()
export class EmailDispatchService {
  private readonly logger = new Logger(EmailDispatchService.name);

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
          `Falha ao processar o e-mail ${claim.id} (${claim.kind}): ${errorCodeOf(error)}`,
        );
      }
    }
    return sent;
  }

  /**
   * Numa transação curta, trava os vencidos (pulando os que outra instância já
   * travou), soma a tentativa e adia o próximo envio. Assim duas instâncias
   * não pegam a mesma mensagem, e uma queda no meio não a perde.
   */
  private claim(now: Date): Promise<Claim[]> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Claim[]>`
        SELECT "id", "kind"::text AS "kind", "attempts"
        FROM "EmailMessage"
        WHERE "status" = 'PENDING'
          AND "nextAttemptAt" <= ${now.toISOString()}::timestamptz
        ORDER BY "nextAttemptAt", "id"
        LIMIT ${BATCH_SIZE}
        FOR UPDATE SKIP LOCKED`;
      if (rows.length === 0) return [];
      await tx.emailMessage.updateMany({
        where: { id: { in: rows.map((row) => row.id) } },
        data: {
          attempts: { increment: 1 },
          nextAttemptAt: minutesAfter(now, LEASE_MINUTES),
        },
      });
      return rows.map((row) => ({ ...row, attempts: row.attempts + 1 }));
    });
  }

  /** Envia a mensagem, se ela ainda for desta execução e ainda valer. */
  private async deliver(
    claim: Claim,
    now: Date,
    config: EnabledConfig,
  ): Promise<boolean> {
    const message = await this.prisma.emailMessage.findUnique({
      where: { id: claim.id },
      select: {
        status: true,
        attempts: true,
        createdAt: true,
        userId: true,
        user: {
          select: {
            email: true,
            inspectorProfile: { select: { verified: true } },
          },
        },
        appointment: { select: APPOINTMENT_SELECT },
      },
    });
    // Um lote lento pode passar da reserva: se outra instância reservou de
    // novo, a mensagem é dela.
    if (message?.status !== 'PENDING' || message.attempts !== claim.attempts) {
      return false;
    }
    const stillClaimed = {
      id: claim.id,
      status: 'PENDING' as const,
      attempts: claim.attempts,
    };

    const content =
      now.getTime() - message.createdAt.getTime() > MAX_AGE_MS
        ? null
        : contentOf(claim.kind, message, now, config.webBaseUrl);
    if (content === null) {
      await this.prisma.emailMessage.updateMany({
        where: stillClaimed,
        data: { status: 'SKIPPED' },
      });
      return false;
    }

    try {
      await this.sender.send({
        id: claim.id,
        to: message.user.email,
        ...content,
      });
    } catch (error) {
      await this.registerFailure(claim, now, error);
      return false;
    }

    // Sem filtrar pela tentativa: o e-mail saiu, de quem quer que seja a
    // reserva agora.
    await this.prisma.emailMessage.updateMany({
      where: { id: claim.id, status: 'PENDING' },
      data: { status: 'SENT', sentAt: now, lastError: null },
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
    await this.prisma.emailMessage.updateMany({
      where: { id, status: 'PENDING', attempts },
      data:
        delay === undefined
          ? { status: 'FAILED', lastError: code }
          : { nextAttemptAt: minutesAfter(now, delay), lastError: code },
    });
    if (delay === undefined) {
      this.logger.error(
        `E-mail ${id} (${kind}) não enviado depois de ${attempts} tentativas: ${code}`,
      );
    } else {
      this.logger.warn(
        `E-mail ${id} (${kind}) não enviado (tentativa ${attempts}): ${code}`,
      );
    }
  }
}
