import type { EmailKind } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

export interface QueuedEmail {
  kind: EmailKind;
  /** Destinatário. */
  userId: string;
  appointmentId: string;
}

/**
 * Põe um aviso na fila. Chame com o `tx` da transação que muda o estado, para
 * os dois serem gravados juntos ou nenhum. O mesmo aviso não entra duas vezes
 * (índice único): a repetição é ignorada, sem erro. `now` vem do CLOCK, o
 * mesmo relógio da regra das 48 horas e das tentativas.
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
