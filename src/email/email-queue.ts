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
export async function enqueueEmail(
  db: Pick<PrismaService, 'emailMessage'>,
  message: QueuedEmail,
  now: Date,
): Promise<void> {
  await db.emailMessage.createMany({
    data: [{ ...message, createdAt: now, nextAttemptAt: now }],
    skipDuplicates: true,
  });
}
