import { AppointmentReminderService } from './appointment-reminder.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

describe('AppointmentReminderService', () => {
  const now = new Date('2030-01-02T12:00:00.000Z');
  const DAY_MS = 24 * 3_600_000;
  const startsAt = new Date('2030-01-03T10:00:00.000Z');

  let prisma: {
    appointment: { findMany: ReturnType<typeof vi.fn> };
    emailMessage: { createMany: ReturnType<typeof vi.fn> };
  };
  let service: AppointmentReminderService;

  /** Confirmada `leadMs` antes do horário. */
  const row = (id: string, leadMs = DAY_MS) => ({
    id,
    buyerId: `buyer-${id}`,
    sellerId: `seller-${id}`,
    inspectorUserId: `inspector-${id}`,
    startsAt,
    acceptedAt: new Date(startsAt.getTime() - leadMs),
  });

  const message = (appointmentId: string, userId: string) => ({
    kind: 'APPOINTMENT_REMINDER',
    userId,
    appointmentId,
    createdAt: now,
    nextAttemptAt: now,
  });

  const messages = (id: string) => [
    message(id, `buyer-${id}`),
    message(id, `seller-${id}`),
    message(id, `inspector-${id}`),
  ];

  beforeEach(() => {
    prisma = {
      appointment: { findMany: vi.fn().mockResolvedValue([row('a1')]) },
      emailMessage: { createMany: vi.fn().mockResolvedValue({ count: 3 }) },
    };
    service = new AppointmentReminderService(
      prisma as unknown as PrismaService,
    );
  });

  describe('enqueueDue', () => {
    it('lê só as confirmadas que começam nas próximas 24 horas e ainda sem lembrete, com os campos mínimos', async () => {
      await service.enqueueDue(now);

      expect(prisma.appointment.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.appointment.findMany).toHaveBeenCalledWith({
        where: {
          status: 'ACCEPTED',
          startsAt: { gt: now, lte: new Date('2030-01-03T12:00:00.000Z') },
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
    });

    it('põe na fila três avisos por agendamento, com a hora recebida, num createMany só', async () => {
      prisma.appointment.findMany.mockResolvedValue([row('a1'), row('a2')]);

      await service.enqueueDue(now);

      expect(prisma.emailMessage.createMany).toHaveBeenCalledTimes(1);
      expect(prisma.emailMessage.createMany).toHaveBeenCalledWith({
        data: [...messages('a1'), ...messages('a2')],
        skipDuplicates: true,
      });
    });

    it('lembra a confirmada com exatamente 24 horas de antecedência e não a que tem 1 ms a menos', async () => {
      prisma.appointment.findMany.mockResolvedValue([
        row('exata'),
        row('tarde', DAY_MS - 1),
      ]);

      await service.enqueueDue(now);

      expect(prisma.emailMessage.createMany).toHaveBeenCalledWith({
        data: messages('exata'),
        skipDuplicates: true,
      });
    });

    it('não lembra o agendamento sem acceptedAt', async () => {
      prisma.appointment.findMany.mockResolvedValue([
        { ...row('sem'), acceptedAt: null },
        row('com'),
      ]);

      await expect(service.enqueueDue(now)).resolves.toBe(1);

      expect(prisma.emailMessage.createMany).toHaveBeenCalledWith({
        data: messages('com'),
        skipDuplicates: true,
      });
    });

    it('devolve quantos agendamentos passaram no filtro', async () => {
      prisma.appointment.findMany.mockResolvedValue([
        row('a1'),
        row('a2'),
        row('tarde', DAY_MS - 1),
      ]);

      await expect(service.enqueueDue(now)).resolves.toBe(2);
    });

    it('sem candidatos, não grava na fila', async () => {
      prisma.appointment.findMany.mockResolvedValue([]);

      await expect(service.enqueueDue(now)).resolves.toBe(0);

      expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
    });

    it('sem nenhum candidato válido, não grava na fila', async () => {
      prisma.appointment.findMany.mockResolvedValue([row('tarde', DAY_MS - 1)]);

      await expect(service.enqueueDue(now)).resolves.toBe(0);

      expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
    });

    it('deixa o erro da leitura subir', async () => {
      const failure = new Error('banco fora do ar');
      prisma.appointment.findMany.mockRejectedValue(failure);

      await expect(service.enqueueDue(now)).rejects.toBe(failure);
    });

    it('deixa o erro da fila subir', async () => {
      const failure = new Error('fila fora do ar');
      prisma.emailMessage.createMany.mockRejectedValue(failure);

      await expect(service.enqueueDue(now)).rejects.toBe(failure);
    });
  });
});
