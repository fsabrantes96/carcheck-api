import type { PrismaService } from '../prisma/prisma.service.js';
import { enqueueEmail } from './email-queue.js';

const NOW = new Date('2030-01-01T12:00:00.000Z');

describe('enqueueEmail', () => {
  const createMany = vi.fn();
  const db = { emailMessage: { createMany } } as unknown as PrismaService;

  beforeEach(() => {
    createMany.mockReset().mockResolvedValue({ count: 1 });
  });

  it('grava o aviso de agendamento com o appointmentId e a hora recebida', async () => {
    await enqueueEmail(
      db,
      { kind: 'REPORT_READY', userId: 'u1', appointmentId: 'a1' },
      NOW,
    );

    expect(createMany.mock.calls).toStrictEqual([
      [
        {
          data: [
            {
              kind: 'REPORT_READY',
              userId: 'u1',
              appointmentId: 'a1',
              createdAt: NOW,
              nextAttemptAt: NOW,
            },
          ],
          skipDuplicates: true,
        },
      ],
    ]);
  });

  it('grava o aviso de senha trocada sem agendamento', async () => {
    await enqueueEmail(db, { kind: 'PASSWORD_CHANGED', userId: 'u1' }, NOW);

    expect(createMany.mock.calls).toStrictEqual([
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

  it('não compila sem o agendamento certo para o tipo (conferido pelo tsc)', () => {
    // Nunca é chamada: quem confere é o `tsc --noEmit`.
    const invalid = () => [
      // @ts-expect-error aviso de agendamento sem appointmentId
      enqueueEmail(db, { kind: 'REPORT_READY', userId: 'u1' }, NOW),
      enqueueEmail(
        db,
        // @ts-expect-error o aviso da conta não tem appointmentId
        { kind: 'PASSWORD_CHANGED', userId: 'u1', appointmentId: 'a1' },
        NOW,
      ),
    ];

    expect(invalid).toBeTypeOf('function');
    expect(createMany).not.toHaveBeenCalled();
  });
});
