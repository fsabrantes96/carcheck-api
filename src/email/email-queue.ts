import type { EmailKind } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** Os avisos sem agendamento: o da conta e os do perfil de avaliador. */
export type NoAppointmentEmailKind = Extract<
  EmailKind,
  | 'PASSWORD_CHANGED'
  | 'INSPECTOR_PROFILE_PENDING'
  | 'INSPECTOR_PROFILE_VERIFIED'
>;

/** Os avisos de agendamento: todos os outros. */
export type AppointmentEmailKind = Exclude<EmailKind, NoAppointmentEmailKind>;

/** Aviso com agendamento, ou um dos que não têm. */
export type QueuedEmail = {
  /** Destinatário. */
  userId: string;
} & (
  | { kind: AppointmentEmailKind; appointmentId: string }
  | { kind: NoAppointmentEmailKind; appointmentId?: never }
);

/**
 * Põe um aviso na fila. Chame com o `tx` da transação que muda o estado, para
 * os dois serem gravados juntos ou nenhum. O mesmo aviso de agendamento não
 * entra duas vezes (índice único): a repetição é ignorada, sem erro. Os sem
 * appointmentId entram a cada chamada. `now` vem do CLOCK, o mesmo
 * relógio da regra das 48 horas e das tentativas.
 */
export function enqueueEmail(
  db: Pick<PrismaService, 'emailMessage'>,
  message: QueuedEmail,
  now: Date,
): Promise<void> {
  return enqueueEmails(db, [message], now);
}

/**
 * Vários avisos numa gravação só, para o número de comandos da transação não
 * crescer com o de avisos. Lista vazia não grava nada.
 */
export async function enqueueEmails(
  db: Pick<PrismaService, 'emailMessage'>,
  messages: QueuedEmail[],
  now: Date,
): Promise<void> {
  if (messages.length === 0) return;
  await db.emailMessage.createMany({
    data: messages.map((message) => ({
      ...message,
      createdAt: now,
      nextAttemptAt: now,
    })),
    skipDuplicates: true,
  });
}
