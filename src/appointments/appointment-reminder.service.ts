import { Injectable } from '@nestjs/common';
import { enqueueEmails } from '../email/email-queue.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { REMINDER_LEAD_HOURS } from './appointments.constants.js';

const LEAD_MS = REMINDER_LEAD_HOURS * 3_600_000;

/**
 * Lembrete das avaliações confirmadas que estão chegando. É a regra; quem
 * agenda a execução é o AppointmentReminderCron.
 */
@Injectable()
export class AppointmentReminderService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Põe na fila o aviso ao comprador, ao vendedor e ao avaliador de cada
   * avaliação confirmada que começa nas próximas REMINDER_LEAD_HOURS horas e
   * ainda não tem lembrete. Com a API parada, o lembrete atrasado sai na
   * volta, enquanto a avaliação não começou.
   *
   * Sem transação nem lock: um cancelamento entre a leitura e a gravação deixa
   * o lembrete na fila, e o envio o descarta. Duas instâncias ao mesmo tempo
   * não duplicam (índice único e skipDuplicates), mas as duas podem devolver o
   * mesmo número, o que é aceito.
   *
   * @returns quantos agendamentos passaram no filtro
   */
  async enqueueDue(now: Date): Promise<number> {
    const candidates = await this.prisma.appointment.findMany({
      where: {
        status: 'ACCEPTED',
        startsAt: { gt: now, lte: new Date(now.getTime() + LEAD_MS) },
        emailMessages: { none: { kind: 'APPOINTMENT_REMINDER' } },
      },
      select: {
        id: true,
        buyerId: true,
        sellerId: true,
        inspectorUserId: true,
        startsAt: true,
        acceptedAt: true,
      },
    });
    // Confirmada em cima da hora não é lembrada. O filtro fica no código
    // porque o Prisma não faz conta entre colunas.
    const due = candidates.filter(
      ({ startsAt, acceptedAt }) =>
        acceptedAt !== null &&
        acceptedAt.getTime() <= startsAt.getTime() - LEAD_MS,
    );

    await enqueueEmails(
      this.prisma,
      due.flatMap(({ id, buyerId, sellerId, inspectorUserId }) =>
        [buyerId, sellerId, inspectorUserId].map((userId) => ({
          kind: 'APPOINTMENT_REMINDER' as const,
          userId,
          appointmentId: id,
        })),
      ),
      now,
    );
    return due.length;
  }
}
