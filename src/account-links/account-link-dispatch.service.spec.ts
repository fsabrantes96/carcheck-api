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
