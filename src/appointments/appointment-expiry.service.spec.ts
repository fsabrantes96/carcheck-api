import { AppointmentExpiryService } from './appointment-expiry.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

describe('AppointmentExpiryService', () => {
  const now = new Date('2030-01-02T12:00:00.000Z');

  let prisma: {
    $transaction: ReturnType<typeof vi.fn>;
    appointment: {
      updateMany: ReturnType<typeof vi.fn>;
      updateManyAndReturn: ReturnType<typeof vi.fn>;
    };
    emailMessage: { createMany: ReturnType<typeof vi.fn> };
  };
  let service: AppointmentExpiryService;

  const row = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    buyerId: `buyer-${id}`,
    sellerId: 'seller',
    inspectorUserId: 'inspector',
    sellerAcceptedAt: null,
    acceptedAt: null,
    ...overrides,
  });

  const message = (appointmentId: string, userId: string) => ({
    kind: 'APPOINTMENT_EXPIRED',
    userId,
    appointmentId,
    createdAt: now,
    nextAttemptAt: now,
  });

  beforeEach(() => {
    prisma = {
      $transaction: vi.fn(),
      appointment: {
        updateMany: vi.fn().mockResolvedValue({ count: 3 }),
        updateManyAndReturn: vi
          .fn()
          .mockResolvedValue([row('a1'), row('a2'), row('a3')]),
      },
      emailMessage: { createMany: vi.fn().mockResolvedValue({ count: 3 }) },
    };
    prisma.$transaction.mockImplementation(
      (fn: (client: typeof prisma) => Promise<unknown>) => fn(prisma),
    );
    service = new AppointmentExpiryService(prisma as unknown as PrismaService);
  });

  describe('expireDue', () => {
    it('faz um único updateManyAndReturn com os estados expiráveis e o prazo comparado ao now recebido', async () => {
      await service.expireDue(now);

      expect(prisma.appointment.updateManyAndReturn).toHaveBeenCalledTimes(1);
      expect(prisma.appointment.updateManyAndReturn).toHaveBeenCalledWith({
        where: {
          status: { in: ['AWAITING_SELLER', 'REQUESTED', 'AWAITING_PAYMENT'] },
          expiresAt: { lte: now },
        },
        data: { status: 'EXPIRED', endedBy: 'SYSTEM', endedAt: now },
        select: {
          id: true,
          buyerId: true,
          sellerId: true,
          inspectorUserId: true,
          sellerAcceptedAt: true,
          acceptedAt: true,
        },
      });
    });

    it('nunca inclui ACCEPTED, PAID nem estados posteriores no filtro', async () => {
      await service.expireDue(now);

      expect(prisma.appointment.updateManyAndReturn).toHaveBeenCalledTimes(1);
      const { where } = prisma.appointment.updateManyAndReturn.mock.calls[0][0];
      for (const status of [
        'ACCEPTED',
        'PAID',
        'REPORT_SUBMITTED',
        'DISPUTED',
        'COMPLETED',
      ]) {
        expect(where.status.in).not.toContain(status);
      }
    });

    it('devolve quantos agendamentos expirou', async () => {
      await expect(service.expireDue(now)).resolves.toBe(3);
    });

    it('devolve 0 quando não há vencidos', async () => {
      prisma.appointment.updateManyAndReturn.mockResolvedValue([]);

      await expect(service.expireDue(now)).resolves.toBe(0);
    });

    it('deixa o erro do banco subir (quem chama decide o que fazer)', async () => {
      const failure = new Error('banco fora do ar');
      prisma.appointment.updateManyAndReturn.mockRejectedValue(failure);

      await expect(service.expireDue(now)).rejects.toBe(failure);
    });
  });

  describe('avisos do vencimento', () => {
    it('grava os avisos na mesma transação, com a hora recebida: comprador sempre, vendedor se tinha aprovado, ninguém na etapa de pagamento', async () => {
      prisma.appointment.updateManyAndReturn.mockResolvedValue([
        row('a1'),
        row('a2', { sellerAcceptedAt: now }),
        row('a3', { sellerAcceptedAt: now, acceptedAt: now }),
      ]);

      await service.expireDue(now);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(
        prisma.emailMessage.createMany.mock.calls.flatMap(
          ([args]) => (args as { data: unknown[] }).data,
        ),
      ).toEqual([
        message('a1', 'buyer-a1'),
        message('a2', 'buyer-a2'),
        message('a2', 'seller'),
      ]);
    });

    it('sem vencidos, não grava na fila', async () => {
      prisma.appointment.updateManyAndReturn.mockResolvedValue([]);

      await service.expireDue(now);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
    });

    it('o erro da fila sobe', async () => {
      const failure = new Error('fila fora do ar');
      prisma.emailMessage.createMany.mockRejectedValue(failure);

      await expect(service.expireDue(now)).rejects.toBe(failure);
    });
  });
});
