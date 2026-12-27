import { ConflictException, NotFoundException } from '@nestjs/common';
import { rejectionCode } from '../../test/support/error-code.js';
import { FakeClock } from '../../test/support/fake-clock.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AdminInspectorsService } from './admin-inspectors.service.js';

const NOW = new Date('2030-01-01T12:00:00.000Z');

/** A linha do perfil como a consulta do admin a devolve. */
function row(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    userId: `user-${id}`,
    bio: 'Mecânico há 15 anos.',
    specialties: ['ENGINE'],
    city: 'Barretos',
    state: 'SP',
    addressStreet: 'Rua das Oficinas',
    addressNumber: '123',
    addressComplement: null,
    addressNeighborhood: 'Centro',
    addressZipCode: '14780000',
    serviceRadiusKm: 30,
    basePriceCents: 15000,
    verified: false,
    createdAt: new Date('2029-12-01T00:00:00.000Z'),
    updatedAt: NOW,
    user: { name: 'Ivo', email: 'ivo@x.com', emailVerifiedAt: NOW },
    verifications: [],
    ...overrides,
  };
}

function prismaMock() {
  return {
    inspectorProfile: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      findUniqueOrThrow: vi.fn().mockResolvedValue(row('p1')),
    },
    appointment: { groupBy: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn(),
  };
}

function txMock(verified: boolean) {
  return {
    $queryRaw: vi.fn().mockResolvedValue([]),
    inspectorProfile: {
      findUnique: vi.fn().mockResolvedValue({ userId: 'u1', verified }),
      update: vi.fn(),
    },
    inspectorVerification: { create: vi.fn() },
    emailMessage: { createMany: vi.fn() },
    appointment: { update: vi.fn(), updateMany: vi.fn() },
  };
}

describe('AdminInspectorsService', () => {
  let prisma: ReturnType<typeof prismaMock>;
  let service: AdminInspectorsService;

  beforeEach(() => {
    prisma = prismaMock();
    prisma.$transaction.mockImplementation((queries: Promise<unknown>[]) =>
      Promise.all(queries),
    );
    service = new AdminInspectorsService(
      prisma as unknown as PrismaService,
      new FakeClock(NOW),
    );
  });

  describe('list', () => {
    it.each([
      ['PENDING', false, 'asc'],
      ['VERIFIED', true, 'desc'],
    ] as const)(
      '%s filtra por verified=%s e ordena por createdAt %s, desempatando por id',
      async (status, verified, direction) => {
        await service.list({ status, page: 3, limit: 10 });

        expect(prisma.inspectorProfile.findMany.mock.calls).toMatchObject([
          [
            {
              where: { verified },
              orderBy: [{ createdAt: direction }, { id: direction }],
              skip: 20,
              take: 10,
            },
          ],
        ]);
        expect(prisma.inspectorProfile.count.mock.calls).toEqual([
          [{ where: { verified } }],
        ]);
      },
    );

    it('do usuário e do administrador, lê só o necessário', async () => {
      await service.list({ status: 'PENDING', page: 1, limit: 20 });

      expect(prisma.inspectorProfile.findMany.mock.calls).toMatchObject([
        [
          {
            include: {
              user: {
                select: { name: true, email: true, emailVerifiedAt: true },
              },
              verifications: {
                select: {
                  verified: true,
                  createdAt: true,
                  admin: { select: { name: true } },
                },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                take: 1,
              },
            },
          },
        ],
      ]);
    });

    it('conta as avaliações confirmadas futuras da página numa consulta só', async () => {
      prisma.inspectorProfile.findMany.mockResolvedValue([
        row('p1'),
        row('p2'),
      ]);
      prisma.inspectorProfile.count.mockResolvedValue(2);
      prisma.appointment.groupBy.mockResolvedValue([
        { inspectorUserId: 'user-p2', _count: { _all: 3 } },
      ]);

      const result = await service.list({
        status: 'PENDING',
        page: 1,
        limit: 20,
      });

      expect(prisma.appointment.groupBy.mock.calls).toEqual([
        [
          {
            by: ['inspectorUserId'],
            where: {
              inspectorUserId: { in: ['user-p1', 'user-p2'] },
              status: 'ACCEPTED',
              startsAt: { gt: NOW },
            },
            _count: { _all: true },
          },
        ],
      ]);
      expect(result.items).toMatchObject([
        { id: 'p1', upcomingAppointments: 0 },
        { id: 'p2', upcomingAppointments: 3 },
      ]);
      expect(result.total).toBe(2);
    });

    it('cada item tem só os campos do DTO do administrador', async () => {
      const at = new Date('2029-12-02T00:00:00.000Z');
      prisma.inspectorProfile.findMany.mockResolvedValue([
        row('p1', {
          verifications: [
            { verified: false, createdAt: at, admin: { name: 'Ana' } },
          ],
        }),
      ]);

      const { items } = await service.list({
        status: 'PENDING',
        page: 1,
        limit: 20,
      });

      expect(
        items.map((item) => Object.fromEntries(Object.entries(item))),
      ).toStrictEqual([
        {
          id: 'p1',
          name: 'Ivo',
          bio: 'Mecânico há 15 anos.',
          specialties: ['ENGINE'],
          city: 'Barretos',
          state: 'SP',
          neighborhood: 'Centro',
          serviceRadiusKm: 30,
          basePriceCents: 15000,
          verified: false,
          email: 'ivo@x.com',
          emailVerified: true,
          address: expect.objectContaining({ street: 'Rua das Oficinas' }),
          createdAt: new Date('2029-12-01T00:00:00.000Z'),
          upcomingAppointments: 0,
          lastChange: { verified: false, at, adminName: 'Ana' },
        },
      ]);
    });

    it('sem registro e sem endereço, lastChange e address são null', async () => {
      prisma.inspectorProfile.findMany.mockResolvedValue([
        row('p1', {
          addressStreet: null,
          addressNumber: null,
          addressNeighborhood: null,
          addressZipCode: null,
          user: { name: 'Ivo', email: 'ivo@x.com', emailVerifiedAt: null },
        }),
      ]);

      const { items } = await service.list({
        status: 'PENDING',
        page: 1,
        limit: 20,
      });

      expect(items).toMatchObject([
        { lastChange: null, address: null, emailVerified: false },
      ]);
    });
  });

  describe.each([
    {
      action: 'verify' as const,
      before: false,
      conflict: 'Este avaliador já está verificado',
    },
    {
      action: 'unverify' as const,
      before: true,
      conflict: 'Este avaliador não está verificado',
    },
  ])('$action', ({ action, before, conflict }) => {
    let tx: ReturnType<typeof txMock>;

    const useTx = (verified: boolean) => {
      tx = txMock(verified);
      prisma.$transaction.mockImplementation(
        (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
      );
    };

    beforeEach(() => useTx(before));

    it('trava o perfil com FOR NO KEY UPDATE como primeira instrução e só então lê o estado', async () => {
      await service[action]('p1', 'admin');

      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      const [strings, ...values] = tx.$queryRaw.mock.calls[0] as [
        string[],
        ...unknown[],
      ];
      expect(strings.join('?')).toMatch(
        /FROM "InspectorProfile" WHERE "id" = \?\s+FOR NO KEY UPDATE\s*$/,
      );
      expect(values).toEqual(['p1']);
      expect(tx.inspectorProfile.findUnique).toHaveBeenCalledTimes(1);
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.inspectorProfile.findUnique.mock.invocationCallOrder[0]!,
      );
    });

    it('grava o perfil e o registro, com o administrador e a hora do CLOCK', async () => {
      await service[action]('p1', 'admin');

      expect(tx.inspectorProfile.update.mock.calls).toEqual([
        [{ where: { id: 'p1' }, data: { verified: !before } }],
      ]);
      expect(tx.inspectorVerification.create.mock.calls).toEqual([
        [
          {
            data: {
              profileId: 'p1',
              adminId: 'admin',
              verified: !before,
              createdAt: NOW,
            },
          },
        ],
      ]);
    });

    it('não toca nos agendamentos', async () => {
      await service[action]('p1', 'admin');

      expect(tx.inspectorProfile.update).toHaveBeenCalledTimes(1);
      expect(tx.appointment.update).not.toHaveBeenCalled();
      expect(tx.appointment.updateMany).not.toHaveBeenCalled();
    });

    it('lança 409 INVALID_STATE quando o perfil já está no estado pedido, sem gravar', async () => {
      useTx(!before);

      const promise = service[action]('p1', 'admin');

      await expect(promise).rejects.toBeInstanceOf(ConflictException);
      await expect(promise).rejects.toThrow(conflict);
      await expect(rejectionCode(promise)).resolves.toBe('INVALID_STATE');
      expect(tx.inspectorProfile.update).not.toHaveBeenCalled();
      expect(tx.inspectorVerification.create).not.toHaveBeenCalled();
      expect(tx.emailMessage.createMany).not.toHaveBeenCalled();
    });

    it('lança 404 INSPECTOR_NOT_FOUND quando o perfil não existe', async () => {
      tx.inspectorProfile.findUnique.mockResolvedValue(null);

      const promise = service[action]('p1', 'admin');

      await expect(promise).rejects.toBeInstanceOf(NotFoundException);
      await expect(rejectionCode(promise)).resolves.toBe('INSPECTOR_NOT_FOUND');
      expect(tx.inspectorVerification.create).not.toHaveBeenCalled();
    });
  });

  describe('e-mail', () => {
    const useTx = (verified: boolean) => {
      const tx = txMock(verified);
      prisma.$transaction.mockImplementation(
        (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
      );
      return tx;
    };

    it('verify põe o aviso de verificado na fila do avaliador, pelo tx', async () => {
      const tx = useTx(false);

      await service.verify('p1', 'admin');

      expect(tx.emailMessage.createMany.mock.calls).toMatchObject([
        [{ data: [{ kind: 'INSPECTOR_PROFILE_VERIFIED', userId: 'u1' }] }],
      ]);
    });

    it('unverify grava o registro sem mandar e-mail', async () => {
      const tx = useTx(true);

      await service.unverify('p1', 'admin');

      expect(tx.inspectorVerification.create).toHaveBeenCalledTimes(1);
      expect(tx.emailMessage.createMany).not.toHaveBeenCalled();
    });
  });
});
