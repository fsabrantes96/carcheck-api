import type { EmailConfig } from '../config/email-config.js';
import type { EmailSender } from '../email/email-sender.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AccountLinkDispatchService } from './account-link-dispatch.service.js';

const NOW = new Date('2030-01-01T12:00:00.000Z');

function setup(config: EmailConfig) {
  const prisma = {
    $transaction: vi.fn((callback: (tx: unknown) => unknown) =>
      callback(prisma),
    ),
    $queryRaw: vi
      .fn()
      .mockResolvedValue([
        { id: 'l1', kind: 'EMAIL_VERIFICATION', attempts: 0 },
      ]),
    accountLink: {
      findUnique: vi.fn().mockResolvedValue({
        status: 'PENDING',
        attempts: 1,
        createdAt: NOW,
        revokedAt: null,
        user: { email: 'maria@x.com', emailVerifiedAt: null },
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const sender = { send: vi.fn() };
  const service = new AccountLinkDispatchService(
    prisma as unknown as PrismaService,
    config,
    sender as unknown as EmailSender,
  );
  return { prisma, sender, service };
}

describe('AccountLinkDispatchService com EMAIL_ENABLED=false', () => {
  it('não toca na fila nem envia', async () => {
    const { prisma, sender, service } = setup({ enabled: false });

    await expect(service.dispatchDue(NOW)).resolves.toBe(0);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.accountLink.findUnique).not.toHaveBeenCalled();
    expect(prisma.accountLink.updateMany).not.toHaveBeenCalled();
    expect(sender.send).not.toHaveBeenCalled();
  });
});

describe('AccountLinkDispatchService: o que muda por tipo de link', () => {
  const HOUR = 3_600_000;
  const config: EmailConfig = {
    enabled: true,
    smtpUrl: 'smtp://nao-usado.invalid',
    from: 'nao-responda@carcheck.local',
    webBaseUrl: 'http://web.test',
  };
  type Kind = 'EMAIL_VERIFICATION' | 'PASSWORD_RESET';

  /** Um link na fila há `ageMs`. */
  function queued(kind: Kind, ageMs = 0, emailVerifiedAt: Date | null = null) {
    const context = setup(config);
    context.prisma.$queryRaw.mockResolvedValue([
      { id: 'l1', kind, attempts: 0 },
    ]);
    context.prisma.accountLink.findUnique.mockResolvedValue({
      status: 'PENDING',
      attempts: 1,
      createdAt: new Date(NOW.getTime() - ageMs),
      revokedAt: null,
      user: { email: 'maria@x.com', emailVerifiedAt },
    });
    return context;
  }

  it.each([
    ['EMAIL_VERIFICATION' as const, 24],
    ['PASSWORD_RESET' as const, 1],
  ])('o código de %s vale por %i hora(s)', async (kind, hours) => {
    const { prisma, service } = queued(kind);

    await service.dispatchDue(NOW);

    expect(prisma.accountLink.updateMany.mock.calls[1]?.[0]).toMatchObject({
      data: { expiresAt: new Date(NOW.getTime() + hours * HOUR) },
    });
  });

  it.each([
    ['EMAIL_VERIFICATION' as const, 24],
    ['PASSWORD_RESET' as const, 1],
  ])('%s sai com exatamente %i hora(s) na fila', async (kind, hours) => {
    const { sender, service } = queued(kind, hours * HOUR);

    await expect(service.dispatchDue(NOW)).resolves.toBe(1);

    expect(sender.send).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['EMAIL_VERIFICATION' as const, 24],
    ['PASSWORD_RESET' as const, 1],
  ])('%s não sai com mais de %i hora(s) na fila', async (kind, hours) => {
    const { prisma, sender, service } = queued(kind, hours * HOUR + 1);

    await expect(service.dispatchDue(NOW)).resolves.toBe(0);

    expect(sender.send).not.toHaveBeenCalled();
    expect(prisma.accountLink.updateMany.mock.calls[1]?.[0]).toMatchObject({
      data: { status: 'SKIPPED' },
    });
  });

  it('não envia um link de senha já usado que ficou na fila', async () => {
    const { prisma, sender, service } = queued('PASSWORD_RESET');
    prisma.accountLink.findUnique.mockResolvedValue({
      status: 'PENDING',
      attempts: 1,
      createdAt: NOW,
      revokedAt: null,
      usedAt: NOW,
      user: { email: 'maria@x.com', emailVerifiedAt: NOW },
    });

    await expect(service.dispatchDue(NOW)).resolves.toBe(0);

    expect(sender.send).not.toHaveBeenCalled();
    expect(prisma.accountLink.updateMany.mock.calls[1]?.[0]).toMatchObject({
      data: { status: 'SKIPPED' },
    });
  });

  it('só grava o código novo num link que continua sem uso', async () => {
    const { prisma, service } = queued('PASSWORD_RESET');

    await service.dispatchDue(NOW);

    expect(prisma.accountLink.findUnique.mock.calls[0]?.[0]).toMatchObject({
      select: { usedAt: true },
    });
    expect(prisma.accountLink.updateMany.mock.calls[1]?.[0]).toMatchObject({
      where: { id: 'l1', usedAt: null },
    });
  });

  it.each([
    ['sem confirmação', null],
    ['já confirmado', NOW],
  ])('o link de senha sai com o e-mail %s', async (_case, emailVerifiedAt) => {
    const { sender, service } = queued('PASSWORD_RESET', 0, emailVerifiedAt);

    await expect(service.dispatchDue(NOW)).resolves.toBe(1);

    expect(sender.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'maria@x.com',
        subject: 'Troque a sua senha no CarCheck',
        text: expect.stringContaining('http://web.test/nova-senha#codigo='),
      }),
    );
  });
});

describe('AccountLinkDispatchService com o envio ligado', () => {
  it('só reserva os tipos de link que sabe enviar', async () => {
    const { prisma, service } = setup({
      enabled: true,
      smtpUrl: 'smtp://nao-usado.invalid',
      from: 'nao-responda@carcheck.local',
      webBaseUrl: 'http://web.test',
    });

    await service.dispatchDue(NOW);

    expect(prisma.$queryRaw.mock.calls[0]?.slice(1)).toContainEqual([
      'EMAIL_VERIFICATION',
      'PASSWORD_RESET',
    ]);
  });

  it('não envia quando a linha deixou de ser desta execução ao gravar o código', async () => {
    const { prisma, sender, service } = setup({
      enabled: true,
      smtpUrl: 'smtp://nao-usado.invalid',
      from: 'nao-responda@carcheck.local',
      webBaseUrl: 'http://web.test',
    });
    // A reserva soma a tentativa; a gravação do código não acha a linha.
    prisma.accountLink.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValue({ count: 0 });

    await expect(service.dispatchDue(NOW)).resolves.toBe(0);

    expect(prisma.accountLink.updateMany.mock.calls[1]?.[0]).toMatchObject({
      where: { id: 'l1', status: 'PENDING', attempts: 1, revokedAt: null },
    });
    expect(sender.send).not.toHaveBeenCalled();
  });
});
