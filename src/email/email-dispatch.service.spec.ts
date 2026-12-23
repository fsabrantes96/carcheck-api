import type { EmailConfig } from '../config/email-config.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { EmailDispatchService, errorCodeOf } from './email-dispatch.service.js';
import type { EmailSender } from './email-sender.js';

const NOW = new Date('2030-01-01T12:00:00.000Z');

describe('EmailDispatchService com EMAIL_ENABLED=false', () => {
  it('não toca na fila nem envia', async () => {
    const prisma = {
      $transaction: vi.fn(),
      $queryRaw: vi.fn(),
      emailMessage: {
        findUnique: vi.fn(),
        updateMany: vi.fn(),
      },
    };
    const sender = { send: vi.fn() };
    const config: EmailConfig = { enabled: false };
    const service = new EmailDispatchService(
      prisma as unknown as PrismaService,
      config,
      sender as unknown as EmailSender,
    );

    await expect(service.dispatchDue(NOW)).resolves.toBe(0);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(prisma.emailMessage.findUnique).not.toHaveBeenCalled();
    expect(prisma.emailMessage.updateMany).not.toHaveBeenCalled();
    expect(sender.send).not.toHaveBeenCalled();
  });
});

describe('errorCodeOf (o que vai para o lastError e para o log)', () => {
  it.each([
    [{ code: 'ETIMEDOUT' }, 'ETIMEDOUT'],
    [{ code: 'EENVELOPE', responseCode: 550 }, 'EENVELOPE'],
    [{ responseCode: 421 }, 'SMTP_421'],
  ])('%j vira %s', (error, expected) => {
    expect(errorCodeOf(error)).toBe(expected);
  });

  const named = (name: string) =>
    Object.assign(new Error('550 vendedor@x.com recusado'), { name });

  it.each([
    ['um TypeError', new TypeError('Vera Vendedora'), 'TypeError'],
    [
      'um code que não é código',
      Object.assign(new RangeError('x'), { code: 'vendedor@x.com' }),
      'RangeError',
    ],
    ['um nome de 40 caracteres', named('A'.repeat(40)), 'A'.repeat(40)],
  ])('sem código conhecido, %s registra o name', (_case, error, expected) => {
    expect(errorCodeOf(error)).toBe(expected);
  });

  it.each([
    new Error('550 vendedor@x.com recusado'),
    named('vendedor@x.com'),
    named('Vera Vendedora'),
    named('A'.repeat(41)),
    named(''),
    { name: 'TypeError' },
    { code: 'vendedor@x.com' },
    { code: 'Vera Vendedora' },
    { responseCode: 'vendedor@x.com' },
    'vendedor@x.com',
    null,
    undefined,
  ])('o que não é um código (%s) vira um texto fixo', (error) => {
    expect(errorCodeOf(error)).toBe('ERRO_DESCONHECIDO');
  });
});
