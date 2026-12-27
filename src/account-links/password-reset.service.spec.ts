import { BadRequestException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { rejectionCode } from '../../test/support/error-code.js';
import { FakeClock } from '../../test/support/fake-clock.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PasswordResetService } from './password-reset.service.js';

vi.mock('bcrypt', () => ({
  hash: vi.fn().mockResolvedValue('hash-novo'),
  hashSync: vi.fn().mockReturnValue('hash-fixo-falso'),
  compare: vi.fn(),
}));

const NOW = new Date('2030-01-02T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const HOUR = 3_600_000;
const INVALID_MESSAGE = 'Este link não vale mais. Peça um novo.';
const PASSWORD = 'senha-nova-123';
/** SHA-256 de "abc". */
const ABC_HASH =
  'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

function createClient() {
  return {
    $queryRaw: vi.fn().mockResolvedValue([]),
    user: {
      findUnique: vi.fn().mockResolvedValue({ id: 'u1' }),
      update: vi.fn(),
    },
    accountLink: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      create: vi.fn(),
    },
    emailMessage: {
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
}

describe('PasswordResetService', () => {
  let prisma: ReturnType<typeof createClient> & {
    $transaction: ReturnType<typeof vi.fn>;
  };
  let service: PasswordResetService;
  const hash = () =>
    vi.mocked(bcrypt.hash) as unknown as ReturnType<typeof vi.fn>;

  beforeAll(() => {
    expect(vi.isMockFunction(bcrypt.hash), 'vi.mock do bcrypt').toBe(true);
  });

  beforeEach(() => {
    hash().mockClear();
    prisma = {
      ...createClient(),
      $transaction: vi.fn((callback: (tx: unknown) => unknown) =>
        callback(prisma),
      ),
    };
    service = new PasswordResetService(
      prisma as unknown as PrismaService,
      new FakeClock(NOW),
    );
  });

  const order = (mock: ReturnType<typeof vi.fn>, call = 0) =>
    mock.mock.invocationCallOrder[call] ?? Number.NaN;

  const lockQuery = (mock: ReturnType<typeof vi.fn>) => {
    const [strings = [], ...values] = (mock.mock.calls[0] ?? []) as [
      string[]?,
      ...unknown[],
    ];
    return { sql: strings.join('?').replace(/\s+/g, ' '), values };
  };

  describe('request', () => {
    const request = () => service.request('maria@x.com');
    const links = (...agesMs: number[]) =>
      prisma.accountLink.findMany.mockResolvedValue(
        agesMs.map((age) => ({ createdAt: ago(age) })),
      );
    const newLink = {
      data: {
        kind: 'PASSWORD_RESET',
        userId: 'u1',
        createdAt: NOW,
        nextAttemptAt: NOW,
      },
    };

    it('procura a conta pelo e-mail', async () => {
      await request();

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { email: 'maria@x.com' },
        select: { id: true },
      });
    });

    it('não grava nada nem dá erro quando o e-mail não tem conta', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(request()).resolves.toBeUndefined();

      expect(prisma.accountLink.create).not.toHaveBeenCalled();
      expect(prisma.accountLink.updateMany).not.toHaveBeenCalled();
    });

    it('cria o link com a hora do CLOCK quando não há outro', async () => {
      await request();

      expect(prisma.accountLink.create.mock.calls).toEqual([[newLink]]);
    });

    it('trava a linha do usuário com FOR NO KEY UPDATE antes de ler os links', async () => {
      await request();

      expect(lockQuery(prisma.$queryRaw).sql).toContain('FROM "User"');
      expect(lockQuery(prisma.$queryRaw).sql).toContain('FOR NO KEY UPDATE');
      expect(lockQuery(prisma.$queryRaw).values).toEqual(['u1']);
      expect(order(prisma.$queryRaw)).toBeLessThan(
        order(prisma.accountLink.findMany),
      );
    });

    it('lê os 5 links de senha mais novos da conta, sem contar os de confirmação', async () => {
      await request();

      expect(prisma.accountLink.findMany).toHaveBeenCalledWith({
        where: { userId: 'u1', kind: 'PASSWORD_RESET' },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { createdAt: true },
      });
    });

    it('não revoga os links anteriores', async () => {
      links(HOUR);

      await request();

      expect(prisma.accountLink.create).toHaveBeenCalledTimes(1);
      expect(prisma.accountLink.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      ['o anterior tem menos de 60 segundos', [59_999]],
      [
        'há 5 links nas últimas 24 horas',
        [HOUR, 2 * HOUR, 3 * HOUR, 4 * HOUR, 24 * HOUR - 1],
      ],
    ])(
      'não cria o link nem dá erro quando %s',
      async (_case, ages: number[]) => {
        links(...ages);

        await expect(request()).resolves.toBeUndefined();

        expect(prisma.accountLink.findMany).toHaveBeenCalled();
        expect(prisma.accountLink.create).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['o anterior tem exatamente 60 segundos', [60_000]],
      [
        'o quinto link sai exatamente da janela de 24 horas',
        [HOUR, 2 * HOUR, 3 * HOUR, 4 * HOUR, 24 * HOUR],
      ],
      ['há 4 links na janela', [HOUR, 2 * HOUR, 3 * HOUR, 4 * HOUR]],
    ])('cria o link quando %s', async (_case, ages: number[]) => {
      links(...ages);

      await request();

      expect(prisma.accountLink.create).toHaveBeenCalledTimes(1);
    });

    it('mede o intervalo com a hora de depois do lock', async () => {
      const clock = new FakeClock(NOW);
      service = new PasswordResetService(
        prisma as unknown as PrismaService,
        clock,
      );
      links(59_999);
      prisma.$queryRaw.mockImplementationOnce(() => {
        clock.advanceMs(1);
        return Promise.resolve([]);
      });

      await request();

      expect(prisma.accountLink.create).toHaveBeenCalledTimes(1);
    });

    it('trava, lê e grava pelo tx', async () => {
      const tx = createClient();
      prisma.$transaction.mockImplementation(
        (callback: (client: unknown) => unknown) => callback(tx),
      );

      await request();

      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.accountLink.findMany).toHaveBeenCalledTimes(1);
      expect(tx.accountLink.create).toHaveBeenCalledTimes(1);
      expect(prisma.accountLink.create).not.toHaveBeenCalled();
    });
  });

  describe('reset', () => {
    const reset = () => service.reset('abc', PASSWORD);
    interface Fields {
      usedAt?: Date | null;
      revokedAt?: Date | null;
      expiresAt?: Date | null;
    }
    const row = (fields: Fields = {}, emailVerifiedAt: Date | null = null) => ({
      id: 'l1',
      userId: 'u1',
      usedAt: null,
      revokedAt: null,
      expiresAt: new Date(NOW.getTime() + 1),
      ...fields,
      user: { emailVerifiedAt },
    });
    /** A leitura antes do bcrypt e a de depois do lock. */
    const link = (
      first: ReturnType<typeof row> | null = row(),
      reread: ReturnType<typeof row> | null = first,
    ) =>
      prisma.accountLink.findFirst
        .mockReset()
        .mockResolvedValueOnce(first)
        .mockResolvedValue(reread);

    const expectInvalid = async (arrange: () => void) => {
      arrange();
      await expect(reset()).rejects.toBeInstanceOf(BadRequestException);
      arrange();
      await expect(reset()).rejects.toThrow(INVALID_MESSAGE);
      arrange();
      expect(await rejectionCode(reset())).toBe('LINK_INVALID');
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.accountLink.updateMany).not.toHaveBeenCalled();
      expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
    };

    it('procura o link pelo hash e pelo tipo, antes e depois do lock', async () => {
      link();

      await reset();

      expect(prisma.accountLink.findFirst.mock.calls[0]?.[0]).toMatchObject({
        where: { tokenHash: ABC_HASH, kind: 'PASSWORD_RESET' },
      });
      expect(prisma.accountLink.findFirst.mock.calls[1]?.[0]).toMatchObject({
        where: { id: 'l1', tokenHash: ABC_HASH, kind: 'PASSWORD_RESET' },
      });
      expect(lockQuery(prisma.$queryRaw).sql).toContain('FOR NO KEY UPDATE');
      expect(lockQuery(prisma.$queryRaw).values).toEqual(['u1']);
      expect(order(prisma.$queryRaw)).toBeLessThan(
        order(prisma.accountLink.findFirst, 1),
      );
    });

    it.each([
      ['inexistente', null],
      ['usado', row({ usedAt: ago(1) })],
      ['revogado', row({ revokedAt: ago(1) })],
      ['sem expiresAt', row({ expiresAt: null })],
      ['com expiresAt igual a agora', row({ expiresAt: NOW })],
      ['vencido', row({ expiresAt: ago(1) })],
    ])(
      'lança 400 com o link %s, sem calcular o bcrypt',
      async (_case, found) => {
        await expectInvalid(() => link(found));

        expect(hash()).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['sumiu', null],
      ['foi usado', row({ usedAt: ago(1) })],
      ['foi revogado', row({ revokedAt: ago(1) })],
      ['venceu', row({ expiresAt: NOW })],
    ])(
      'lança 400 quando o link %s entre a primeira leitura e o lock',
      async (_case, reread) => {
        await expectInvalid(() => link(row(), reread));
      },
    );

    it('lança 400 quando o link vence durante o bcrypt', async () => {
      const clock = new FakeClock(NOW);
      service = new PasswordResetService(
        prisma as unknown as PrismaService,
        clock,
      );
      link(); // vence 1 ms depois de NOW
      hash().mockImplementationOnce(() => {
        clock.advanceMs(1);
        return Promise.resolve('hash-novo');
      });

      await expect(reset()).rejects.toThrow(INVALID_MESSAGE);

      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('lança 400 quando o código é trocado antes da gravação', async () => {
      prisma.accountLink.updateMany.mockResolvedValue({ count: 0 });
      link();

      await expect(reset()).rejects.toThrow(INVALID_MESSAGE);

      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('calcula o bcrypt com o custo do cadastro, fora da transação', async () => {
      link();

      await reset();

      expect(hash().mock.calls).toEqual([[PASSWORD, 10]]);
      expect(order(hash())).toBeLessThan(order(prisma.$transaction));
    });

    it('grava a senha nova, soma 1 na versão da sessão e confirma o e-mail sem confirmação', async () => {
      link();

      await reset();

      expect(prisma.user.update.mock.calls).toStrictEqual([
        [
          {
            where: { id: 'u1' },
            data: {
              passwordHash: 'hash-novo',
              sessionVersion: { increment: 1 },
              emailVerifiedAt: NOW,
            },
          },
        ],
      ]);
    });

    it('não muda a data de uma conta já confirmada', async () => {
      link(row({}, ago(HOUR)));

      await reset();

      expect(prisma.user.update.mock.calls).toStrictEqual([
        [
          {
            where: { id: 'u1' },
            data: {
              passwordHash: 'hash-novo',
              sessionVersion: { increment: 1 },
            },
          },
        ],
      ]);
    });

    it('marca o link como usado e só então revoga os outros de senha, com SKIPPED nos PENDING', async () => {
      link();

      await reset();

      const others = {
        userId: 'u1',
        kind: 'PASSWORD_RESET',
        usedAt: null,
        revokedAt: null,
      };
      expect(prisma.accountLink.updateMany.mock.calls).toEqual([
        [{ where: { id: 'l1', tokenHash: ABC_HASH }, data: { usedAt: NOW } }],
        [
          {
            where: { ...others, status: 'PENDING' },
            data: { revokedAt: NOW, status: 'SKIPPED' },
          },
        ],
        [{ where: others, data: { revokedAt: NOW } }],
      ]);
    });

    it('trava, relê e grava pelo tx', async () => {
      const tx = createClient();
      tx.accountLink.findFirst.mockResolvedValue(row());
      prisma.accountLink.findFirst.mockResolvedValue(row());
      prisma.$transaction.mockImplementation(
        (callback: (client: unknown) => unknown) => callback(tx),
      );

      await reset();

      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.accountLink.findFirst).toHaveBeenCalledTimes(1);
      expect(tx.accountLink.updateMany).toHaveBeenCalledTimes(3);
      expect(tx.user.update).toHaveBeenCalledTimes(1);
      expect(tx.emailMessage.createMany).toHaveBeenCalledTimes(1);
      expect(prisma.accountLink.updateMany).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
    });

    it('põe na fila um aviso só de senha trocada, para a conta, com a hora do CLOCK', async () => {
      const clock = new FakeClock(NOW);
      service = new PasswordResetService(
        prisma as unknown as PrismaService,
        clock,
      );
      // O relógio anda depois da gravação: a fila usa a hora da troca.
      prisma.user.update.mockImplementation(() => {
        clock.advanceMs(1000);
        return Promise.resolve({});
      });
      link(row({ expiresAt: new Date(NOW.getTime() + HOUR) }));

      await reset();

      expect(prisma.emailMessage.createMany.mock.calls).toStrictEqual([
        [
          {
            data: [
              {
                kind: 'PASSWORD_CHANGED',
                userId: 'u1',
                createdAt: NOW,
                nextAttemptAt: NOW,
              },
            ],
            skipDuplicates: true,
          },
        ],
      ]);
    });

    it('usa na fila a hora de depois do lock, a mesma do usedAt', async () => {
      const clock = new FakeClock(NOW);
      service = new PasswordResetService(
        prisma as unknown as PrismaService,
        clock,
      );
      prisma.$queryRaw.mockImplementationOnce(() => {
        clock.advanceMs(1000);
        return Promise.resolve([]);
      });
      link(row({ expiresAt: new Date(NOW.getTime() + HOUR) }));

      await reset();

      const locked = new Date(NOW.getTime() + 1000);
      expect(prisma.accountLink.updateMany.mock.calls[0]?.[0]).toMatchObject({
        data: { usedAt: locked },
      });
      expect(prisma.emailMessage.createMany.mock.calls[0]?.[0]).toMatchObject({
        data: [{ createdAt: locked, nextAttemptAt: locked }],
      });
    });

    it('põe o aviso depois de gravar a senha', async () => {
      link();

      await reset();

      expect(order(prisma.user.update)).toBeLessThan(
        order(prisma.emailMessage.createMany),
      );
    });

    it('não põe aviso quando o código é trocado antes da gravação', async () => {
      prisma.accountLink.updateMany.mockResolvedValue({ count: 0 });
      link();

      await expect(reset()).rejects.toThrow(INVALID_MESSAGE);

      expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
    });

    it('deixa o erro da fila subir, para a transação desfazer a troca', async () => {
      const failure = new Error('fila fora');
      prisma.emailMessage.createMany.mockRejectedValue(failure);
      link();

      await expect(reset()).rejects.toBe(failure);
    });
  });
});
