import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  UnauthorizedException,
} from '@nestjs/common';
import { rejectionCode } from '../../test/support/error-code.js';
import { FakeClock } from '../../test/support/fake-clock.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AccountLinksService } from './account-links.service.js';

const NOW = new Date('2030-01-02T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const HOUR = 3_600_000;
const INVALID_MESSAGE = 'Este link não vale mais. Peça um novo.';
/** SHA-256 de "abc". */
const ABC_HASH =
  'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

describe('AccountLinksService', () => {
  let prisma: {
    $transaction: ReturnType<typeof vi.fn>;
    $queryRaw: ReturnType<typeof vi.fn>;
    user: {
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    accountLink: {
      findMany: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
    };
  };
  let service: AccountLinksService;

  beforeEach(() => {
    prisma = {
      $transaction: vi.fn((callback: (tx: unknown) => unknown) =>
        callback(prisma),
      ),
      $queryRaw: vi.fn().mockResolvedValue([]),
      user: {
        findUnique: vi.fn().mockResolvedValue({ emailVerifiedAt: null }),
        update: vi.fn(),
      },
      accountLink: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        create: vi.fn(),
      },
    };
    service = new AccountLinksService(
      prisma as unknown as PrismaService,
      new FakeClock(NOW),
    );
  });

  /** O SQL da primeira consulta crua e os valores dela. */
  const lockQuery = () => {
    const [strings, ...values] = (prisma.$queryRaw.mock.calls[0] ?? [[]]) as [
      string[],
      ...unknown[],
    ];
    return { sql: strings.join('?').replace(/\s+/g, ' '), values };
  };

  const order = (mock: ReturnType<typeof vi.fn>) =>
    mock.mock.invocationCallOrder[0];

  describe('requestEmailVerification', () => {
    const request = () => service.requestEmailVerification('u1');
    const links = (...agesMs: number[]) =>
      prisma.accountLink.findMany.mockResolvedValue(
        agesMs.map((age) => ({ createdAt: ago(age) })),
      );
    const newLink = {
      data: {
        kind: 'EMAIL_VERIFICATION',
        userId: 'u1',
        createdAt: NOW,
        nextAttemptAt: NOW,
      },
    };

    it('trava a linha do usuário com FOR NO KEY UPDATE antes de ler', async () => {
      await request();

      expect(lockQuery().sql).toContain('FROM "User"');
      expect(lockQuery().sql).toContain('FOR NO KEY UPDATE');
      expect(lockQuery().values).toEqual(['u1']);
      expect(order(prisma.$queryRaw)).toBeLessThan(
        order(prisma.user.findUnique),
      );
    });

    it('lança o 401 do /auth/me quando a conta não existe mais', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(request()).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(request()).rejects.toThrow('Token inválido ou expirado');
      expect(await rejectionCode(request())).toBe('UNAUTHENTICATED');
      expect(prisma.accountLink.create).not.toHaveBeenCalled();
    });

    it('lança 409 quando o e-mail já está confirmado', async () => {
      prisma.user.findUnique.mockResolvedValue({ emailVerifiedAt: ago(HOUR) });

      await expect(request()).rejects.toBeInstanceOf(ConflictException);
      await expect(request()).rejects.toThrow('Seu e-mail já está confirmado');
      expect(await rejectionCode(request())).toBe('EMAIL_ALREADY_VERIFIED');
      expect(prisma.accountLink.create).not.toHaveBeenCalled();
    });

    it('cria o link com a hora do CLOCK quando não há outro', async () => {
      await request();

      expect(prisma.accountLink.create.mock.calls).toEqual([[newLink]]);
    });

    it('lança 429 quando o link anterior tem menos de 60 segundos', async () => {
      links(59_999);

      await expect(request()).rejects.toBeInstanceOf(HttpException);
      await expect(request()).rejects.toMatchObject({ status: 429 });
      await expect(request()).rejects.toThrow(
        'Você acabou de pedir um link. Espere um minuto e tente de novo.',
      );
      expect(await rejectionCode(request())).toBe('LINK_REQUEST_TOO_SOON');
      expect(prisma.accountLink.create).not.toHaveBeenCalled();
    });

    it('aceita com o link anterior de exatamente 60 segundos', async () => {
      links(60_000);

      await request();

      expect(prisma.accountLink.create).toHaveBeenCalledTimes(1);
    });

    it('lança 429 quando há 5 links nas últimas 24 horas', async () => {
      links(HOUR, 2 * HOUR, 3 * HOUR, 4 * HOUR, 24 * HOUR - 1);

      await expect(request()).rejects.toMatchObject({ status: 429 });
      await expect(request()).rejects.toThrow(
        'Você já pediu links demais. Tente de novo mais tarde.',
      );
      expect(await rejectionCode(request())).toBe('LINK_REQUEST_DAILY_LIMIT');
      expect(prisma.accountLink.create).not.toHaveBeenCalled();
    });

    it('com os dois limites atingidos, responde o do intervalo de um minuto', async () => {
      links(30_000, HOUR, 2 * HOUR, 3 * HOUR, 4 * HOUR);

      expect(await rejectionCode(request())).toBe('LINK_REQUEST_TOO_SOON');
    });

    it('aceita quando o quinto link sai exatamente da janela de 24 horas', async () => {
      links(HOUR, 2 * HOUR, 3 * HOUR, 4 * HOUR, 24 * HOUR);

      await request();

      expect(prisma.accountLink.create).toHaveBeenCalledTimes(1);
    });

    it('aceita o quinto link: 4 na janela', async () => {
      links(HOUR, 2 * HOUR, 3 * HOUR, 4 * HOUR);

      await request();

      expect(prisma.accountLink.create).toHaveBeenCalledTimes(1);
    });

    it('lê os 5 links mais novos deste tipo e desta conta', async () => {
      await request();

      expect(prisma.accountLink.findMany).toHaveBeenCalledWith({
        where: { userId: 'u1', kind: 'EMAIL_VERIFICATION' },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { createdAt: true },
      });
    });

    it('revoga os anteriores sem uso, marca SKIPPED os que estavam PENDING e só então cria', async () => {
      await request();

      const previous = {
        userId: 'u1',
        kind: 'EMAIL_VERIFICATION',
        usedAt: null,
        revokedAt: null,
      };
      expect(prisma.accountLink.updateMany.mock.calls).toEqual([
        [
          {
            where: { ...previous, status: 'PENDING' },
            data: { revokedAt: NOW, status: 'SKIPPED' },
          },
        ],
        [{ where: previous, data: { revokedAt: NOW } }],
      ]);
      expect(order(prisma.accountLink.updateMany)).toBeLessThan(
        order(prisma.accountLink.create),
      );
    });
  });

  describe('confirmEmailVerification', () => {
    const confirm = () => service.confirmEmailVerification('abc', 'u1');
    const link = (
      overrides: {
        usedAt?: Date | null;
        revokedAt?: Date | null;
        expiresAt?: Date | null;
        emailVerifiedAt?: Date | null;
      } = {},
    ) => {
      const { emailVerifiedAt = null, ...fields } = overrides;
      prisma.accountLink.findFirst
        .mockReset()
        .mockResolvedValueOnce({ id: 'l1', userId: 'u1' })
        .mockResolvedValue({
          usedAt: null,
          revokedAt: null,
          expiresAt: new Date(NOW.getTime() + 1),
          ...fields,
          user: { emailVerifiedAt },
        });
    };
    const expectInvalid = async (arrange: () => void) => {
      arrange();
      await expect(confirm()).rejects.toBeInstanceOf(BadRequestException);
      arrange();
      await expect(confirm()).rejects.toThrow(INVALID_MESSAGE);
      arrange();
      expect(await rejectionCode(confirm())).toBe('LINK_INVALID');
      expect(prisma.user.update).not.toHaveBeenCalled();
    };

    it('grava o uso do link e a confirmação da conta com a hora do CLOCK', async () => {
      link();

      await confirm();

      expect(prisma.accountLink.updateMany.mock.calls).toEqual([
        [{ where: { id: 'l1', tokenHash: ABC_HASH }, data: { usedAt: NOW } }],
      ]);
      expect(prisma.user.update.mock.calls).toEqual([
        [{ where: { id: 'u1' }, data: { emailVerifiedAt: NOW } }],
      ]);
    });

    it('procura pelo hash e pelo tipo, trava o usuário e lê o link de novo', async () => {
      link();

      await confirm();

      expect(prisma.accountLink.findFirst.mock.calls[0]?.[0]).toMatchObject({
        where: { tokenHash: ABC_HASH, kind: 'EMAIL_VERIFICATION' },
      });
      expect(prisma.accountLink.findFirst.mock.calls[1]?.[0]).toMatchObject({
        where: {
          id: 'l1',
          tokenHash: ABC_HASH,
          kind: 'EMAIL_VERIFICATION',
        },
      });
      expect(lockQuery().sql).toContain('FOR NO KEY UPDATE');
      expect(lockQuery().values).toEqual(['u1']);
      expect(order(prisma.$queryRaw)).toBeLessThan(
        prisma.accountLink.findFirst.mock.invocationCallOrder[1] ?? 0,
      );
    });

    it('lança 400 quando não há link com o código', async () => {
      await expectInvalid(() =>
        prisma.accountLink.findFirst.mockResolvedValue(null),
      );
    });

    it.each([
      ['válido', {}],
      ['vencido', { expiresAt: ago(1) }],
      ['de uma conta já confirmada', { emailVerifiedAt: ago(HOUR) }],
    ])(
      'lança 403 com o link %s de outra conta, sem gravar nada',
      async (_case, fields) => {
        const arrange = () => link(fields);
        const other = () => service.confirmEmailVerification('abc', 'u2');

        arrange();
        await expect(other()).rejects.toBeInstanceOf(ForbiddenException);
        arrange();
        await expect(other()).rejects.toThrow(
          'Este link é de outra conta. Entre com ela para confirmar.',
        );
        arrange();
        expect(await rejectionCode(other())).toBe('LINK_FROM_ANOTHER_ACCOUNT');
        expect(prisma.accountLink.updateMany).not.toHaveBeenCalled();
        expect(prisma.user.update).not.toHaveBeenCalled();
      },
    );

    it('lança 400 quando o código foi trocado entre a primeira leitura e a segunda', async () => {
      await expectInvalid(() =>
        prisma.accountLink.findFirst
          .mockReset()
          .mockResolvedValueOnce({ id: 'l1', userId: 'u1' })
          .mockResolvedValue(null),
      );
    });

    it.each([
      ['usado', { usedAt: ago(1) }],
      ['revogado', { revokedAt: ago(1) }],
      ['sem expiresAt', { expiresAt: null }],
      ['com expiresAt igual a agora', { expiresAt: NOW }],
      ['vencido', { expiresAt: ago(1) }],
    ])('lança 400 com o link %s', async (_case, fields) => {
      await expectInvalid(() => link(fields));
    });

    it('lança 400 quando o código é trocado antes da gravação', async () => {
      prisma.accountLink.updateMany.mockResolvedValue({ count: 0 });

      await expectInvalid(() => link());
    });

    it('não grava nada nem dá erro quando a conta já está confirmada', async () => {
      link({ emailVerifiedAt: ago(HOUR), usedAt: ago(HOUR) });

      await expect(confirm()).resolves.toBeUndefined();

      expect(prisma.accountLink.updateMany).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it.each([
      ['válido e sem uso', {}],
      ['revogado', { revokedAt: ago(1) }],
      ['vencido', { expiresAt: ago(1) }],
    ])(
      'com a conta confirmada e o link %s, não grava nada nem dá erro',
      async (_case, fields) => {
        link({ ...fields, emailVerifiedAt: ago(HOUR) });

        await expect(confirm()).resolves.toBeUndefined();

        expect(prisma.accountLink.updateMany).not.toHaveBeenCalled();
        expect(prisma.user.update).not.toHaveBeenCalled();
      },
    );
  });

  describe('dentro da transação', () => {
    /** Um tx separado do prisma, para ver por onde cada consulta passa. */
    function withSeparateTx() {
      const tx = {
        $queryRaw: vi.fn().mockResolvedValue([]),
        user: {
          findUnique: vi.fn().mockResolvedValue({ emailVerifiedAt: null }),
          update: vi.fn(),
        },
        accountLink: {
          findMany: vi.fn().mockResolvedValue([]),
          findFirst: vi.fn().mockResolvedValue({
            usedAt: null,
            revokedAt: null,
            expiresAt: new Date(NOW.getTime() + 1),
            user: { emailVerifiedAt: null },
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          create: vi.fn(),
        },
      };
      prisma.$transaction.mockImplementation(
        (callback: (client: unknown) => unknown) => callback(tx),
      );
      return tx;
    }

    it('o pedido trava, lê e grava pelo tx', async () => {
      const tx = withSeparateTx();

      await service.requestEmailVerification('u1');

      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.user.findUnique).toHaveBeenCalledTimes(1);
      expect(tx.accountLink.findMany).toHaveBeenCalledTimes(1);
      expect(tx.accountLink.updateMany).toHaveBeenCalledTimes(2);
      expect(tx.accountLink.create).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
      expect(prisma.accountLink.findMany).not.toHaveBeenCalled();
      expect(prisma.accountLink.updateMany).not.toHaveBeenCalled();
      expect(prisma.accountLink.create).not.toHaveBeenCalled();
    });

    it('a confirmação trava, relê e grava pelo tx', async () => {
      const tx = withSeparateTx();
      prisma.accountLink.findFirst.mockResolvedValue({
        id: 'l1',
        userId: 'u1',
      });

      await service.confirmEmailVerification('abc', 'u1');

      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.accountLink.findFirst).toHaveBeenCalledTimes(1);
      expect(tx.accountLink.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.user.update).toHaveBeenCalledTimes(1);
      expect(prisma.accountLink.findFirst).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(prisma.accountLink.updateMany).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });
});
