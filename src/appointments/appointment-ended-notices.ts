import { enqueueEmails } from '../email/email-queue.js';
import type { AppointmentActor, Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { expiredData } from './appointment-deadlines.js';
import { endedNoticeRecipients } from './appointment-ended-recipients.js';
import type { Participant } from './appointments.state-machine.js';

/** O que se lê de cada agendamento encerrado, para decidir quem avisar. */
export const ENDED_APPOINTMENT_SELECT = {
  id: true,
  buyerId: true,
  sellerId: true,
  inspectorUserId: true,
  sellerAcceptedAt: true,
  acceptedAt: true,
} satisfies Prisma.AppointmentSelect;

export type EndedAppointmentRow = Prisma.AppointmentGetPayload<{
  select: typeof ENDED_APPOINTMENT_SELECT;
}>;

const USER_FIELD = {
  BUYER: 'buyerId',
  SELLER: 'sellerId',
  INSPECTOR: 'inspectorUserId',
} as const satisfies Record<Participant, keyof EndedAppointmentRow>;

/**
 * Põe na fila os avisos de cancelamento ou de vencimento, numa gravação só.
 * Chame com o `tx` que encerrou os agendamentos, depois da gravação.
 */
export async function enqueueEndedNotices(
  db: Pick<PrismaService, 'emailMessage'>,
  kind: 'APPOINTMENT_CANCELLED' | 'APPOINTMENT_EXPIRED',
  endedBy: AppointmentActor,
  appointments: EndedAppointmentRow[],
  now: Date,
): Promise<void> {
  const messages = appointments.flatMap((appointment) =>
    endedNoticeRecipients({ ...appointment, endedBy }).map((participant) => ({
      kind,
      userId: appointment[USER_FIELD[participant]],
      appointmentId: appointment.id,
    })),
  );
  await enqueueEmails(db, messages, now);
}

/**
 * Grava EXPIRED no que o `where` alcançar e põe os avisos na fila, numa
 * transação própria: ou os dois ficam, ou nenhum. É o caminho do job e o da
 * ação num pedido vencido. Só as linhas que esta gravação mudou voltam, então
 * duas execuções ao mesmo tempo não avisam duas vezes.
 *
 * @returns quantos agendamentos foram expirados
 */
export function expireAndNotify(
  prisma: PrismaService,
  where: Prisma.AppointmentWhereInput,
  now: Date,
): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const expired = await tx.appointment.updateManyAndReturn({
      where,
      data: expiredData(now),
      select: ENDED_APPOINTMENT_SELECT,
    });
    await enqueueEndedNotices(
      tx,
      'APPOINTMENT_EXPIRED',
      'SYSTEM',
      expired,
      now,
    );
    return expired.length;
  });
}
