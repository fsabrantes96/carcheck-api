import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppointmentReminderService } from '../src/appointments/appointment-reminder.service.js';
import { CLOCK } from '../src/common/clock/clock.js';
import { EMAIL_CONFIG } from '../src/config/email-config.js';
import { EmailDispatchService } from '../src/email/email-dispatch.service.js';
import { EMAIL_SENDER } from '../src/email/email-sender.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { FakeClock } from './support/fake-clock.js';
import { FakeEmailSender } from './support/fake-email-sender.js';
import {
  approveAsSeller,
  hoursFromNow,
  listingPayload,
  registerAndLogin,
  verifiedInspector,
} from './support/fixtures.js';
import type { TestInspector, TestUser } from './support/fixtures.js';
import {
  closeTestApp,
  createTestApp,
  resetDatabase,
} from './support/test-app.js';

/** O lembrete da avaliação, da confirmação ao e-mail enviado. */
describe('Lembrete da avaliação (e2e)', () => {
  const HOUR_MS = 3_600_000;
  const DAY_MS = 24 * HOUR_MS;

  const clock = new FakeClock();
  const sender = new FakeEmailSender();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let reminder: AppointmentReminderService;
  let dispatch: EmailDispatchService;
  let seller: TestUser;
  let buyer: TestUser;
  let inspector: TestInspector;

  beforeAll(async () => {
    app = await createTestApp({
      configure: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(EMAIL_SENDER)
          .useValue(sender)
          .overrideProvider(EMAIL_CONFIG)
          .useValue({
            enabled: true,
            smtpUrl: 'smtp://nao-usado.invalid',
            from: 'CarCheck <nao-responda@carcheck.local>',
            webBaseUrl: 'http://web.test',
          }),
    });
    prisma = app.get(PrismaService);
    reminder = app.get(AppointmentReminderService);
    dispatch = app.get(EmailDispatchService);
  });

  beforeEach(async () => {
    clock.set('2030-01-01T12:00:00.000Z');
    sender.reset();
    await resetDatabase(app);
    seller = await registerAndLogin(app, 'vendedor@x.com', 'Vera Vendedora');
    buyer = await registerAndLogin(app, 'comprador@x.com', 'Bruno Comprador');
    inspector = await verifiedInspector(
      app,
      'avaliador@x.com',
      'Ivo Avaliador',
    );
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  const act = (user: TestUser, id: string, action: string, body?: object) =>
    request(app.getHttpServer())
      .post(`/appointments/${id}/${action}`)
      .set({ Authorization: `Bearer ${user.token}` })
      .send(body)
      .expect(200);

  /** Pedido para daqui a 72 horas. */
  async function createRequest(): Promise<string> {
    const listing = await request(app.getHttpServer())
      .post('/listings')
      .set({ Authorization: `Bearer ${seller.token}` })
      .send(listingPayload({ title: 'Gol 1.0 2018' }))
      .expect(201);
    const res = await request(app.getHttpServer())
      .post('/appointments')
      .set({ Authorization: `Bearer ${buyer.token}` })
      .send({
        listingId: (listing.body as { id: string }).id,
        inspectorProfileId: inspector.profileId,
        startsAt: hoursFromNow(72, clock.now()),
      })
      .expect(201);
    return (res.body as { id: string }).id;
  }

  const run = () => dispatch.dispatchDue(clock.now());
  const enqueue = () => reminder.enqueueDue(clock.now());

  /** Confirmada com 72 horas de antecedência, com a fila já enviada. */
  async function confirmed(): Promise<{ id: string; startsAt: Date }> {
    const id = await createRequest();
    await approveAsSeller(app, seller, id);
    await act(inspector, id, 'accept');
    await run();
    sender.reset();
    const { startsAt } = await prisma.appointment.findUniqueOrThrow({
      where: { id },
    });
    return { id, startsAt };
  }

  /** Muda o relógio para `ms` antes do horário. */
  const before = (startsAt: Date, ms: number) =>
    clock.set(new Date(startsAt.getTime() - ms));

  async function setStartsAt(id: string, startsAt: Date): Promise<void> {
    await prisma.appointment.update({
      where: { id },
      data: { startsAt, endsAt: new Date(startsAt.getTime() + HOUR_MS) },
    });
  }

  const reminders = () =>
    prisma.emailMessage.findMany({
      where: { kind: 'APPOINTMENT_REMINDER' },
      select: { appointmentId: true, userId: true, status: true },
    });

  const statuses = async () =>
    (await reminders()).map((message) => message.status);

  const oneForEach = (appointmentId: string) =>
    [buyer.id, seller.id, inspector.id]
      .sort()
      .map((userId) => ({ appointmentId, userId, status: 'PENDING' }));

  const sorted = async () =>
    (await reminders()).sort((a, b) => a.userId.localeCompare(b.userId));

  it('24 horas e 1 ms antes: nada na fila', async () => {
    const { startsAt } = await confirmed();
    before(startsAt, DAY_MS + 1);

    await expect(enqueue()).resolves.toBe(0);

    expect(await reminders()).toEqual([]);
  });

  it('exatamente 24 horas antes: três avisos, um para cada participante', async () => {
    const { id, startsAt } = await confirmed();
    before(startsAt, DAY_MS);

    await expect(enqueue()).resolves.toBe(1);

    expect(await sorted()).toEqual(oneForEach(id));
  });

  it('os três e-mails saem, cada um com o seu texto e o seu link, sem nome, rua ou preço', async () => {
    const { startsAt } = await confirmed();
    before(startsAt, DAY_MS);
    await enqueue();

    await expect(run()).resolves.toBe(3);

    expect(
      sender.sent
        .map((email) => ({
          to: email.to,
          subject: email.subject,
          intro: email.text.split('\n')[0],
          link: /http:\/\/web\.test\S+/.exec(email.text)?.[0],
        }))
        .sort((a, b) => a.to.localeCompare(b.to)),
    ).toEqual([
      {
        to: 'avaliador@x.com',
        subject: 'Lembrete da sua avaliação',
        intro: 'A avaliação do carro "Gol 1.0 2018" está chegando.',
        link: 'http://web.test/agendamentos?visao=avaliador',
      },
      {
        to: 'comprador@x.com',
        subject: 'Lembrete da sua avaliação',
        intro: 'A avaliação do carro "Gol 1.0 2018" está chegando.',
        link: 'http://web.test/agendamentos?visao=comprador',
      },
      {
        to: 'vendedor@x.com',
        subject: 'Lembrete da sua avaliação',
        intro: 'A avaliação do seu anúncio "Gol 1.0 2018" está chegando.',
        link: 'http://web.test/agendamentos?visao=vendedor',
      },
    ]);
    for (const email of sender.sent) {
      const everything = `${email.subject}\n${email.text}\n${email.html}`;
      expect(everything).toContain('Local: Centro, Barretos');
      for (const secret of [
        'Vera',
        'Bruno',
        'Ivo',
        'Rua das Oficinas',
        'Galpão',
        '14780',
        'R$',
      ]) {
        expect(everything).not.toContain(secret);
      }
    }
  });

  it('rodar de novo no minuto seguinte, e depois de enviado, não cria outro', async () => {
    const { startsAt } = await confirmed();
    before(startsAt, DAY_MS);
    await enqueue();

    clock.advanceMinutes(1);
    await expect(enqueue()).resolves.toBe(0);
    await run();
    clock.advanceMinutes(1);
    await expect(enqueue()).resolves.toBe(0);

    expect(await statuses()).toEqual(['SENT', 'SENT', 'SENT']);
  });

  it('dois enqueueDue simultâneos deixam só três avisos', async () => {
    const { id, startsAt } = await confirmed();
    before(startsAt, DAY_MS);

    let results: Promise<number[]> | undefined;
    // SHARE deixa ler e segura as gravações: as duas leituras terminam antes
    // de qualquer uma gravar, e as duas acham o mesmo agendamento.
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE "EmailMessage" IN SHARE MODE`;
      results = Promise.all([enqueue(), enqueue()]);
      await vi.waitFor(
        async () => {
          const [{ waiting }] = await tx.$queryRaw<{ waiting: number }[]>`
            SELECT count(*)::int AS "waiting" FROM pg_locks
            WHERE relation = '"EmailMessage"'::regclass AND NOT granted`;
          expect(waiting).toBe(2);
        },
        { timeout: 3000 },
      );
    });

    await expect(results).resolves.toEqual([1, 1]);
    expect(await sorted()).toEqual(oneForEach(id));
  });

  it('confirmada com menos de 24 horas de antecedência: nada na fila', async () => {
    const { id } = await confirmed();
    await setStartsAt(id, new Date(clock.now().getTime() + DAY_MS - 1));

    await expect(enqueue()).resolves.toBe(0);

    expect(await reminders()).toEqual([]);
  });

  it('com a API parada até 1 hora antes do horário, o lembrete entra e sai', async () => {
    const { startsAt } = await confirmed();
    before(startsAt, HOUR_MS);

    await expect(enqueue()).resolves.toBe(1);
    await expect(run()).resolves.toBe(3);

    expect(await statuses()).toEqual(['SENT', 'SENT', 'SENT']);
  });

  it('no instante do startsAt o lembrete não entra', async () => {
    const { startsAt } = await confirmed();
    before(startsAt, 0);

    await expect(enqueue()).resolves.toBe(0);

    expect(await reminders()).toEqual([]);
  });

  it.each(['AWAITING_SELLER', 'REQUESTED', 'CANCELLED', 'COMPLETED'] as const)(
    '%s com horário nas próximas 24 horas: nada na fila',
    async (status) => {
      const id = await createRequest();
      if (status !== 'AWAITING_SELLER') {
        await approveAsSeller(app, seller, id);
      }
      if (status === 'CANCELLED') {
        await act(inspector, id, 'accept');
        await act(buyer, id, 'cancel');
      }
      if (status === 'COMPLETED') {
        await act(inspector, id, 'accept');
        await setStartsAt(id, clock.now());
        await act(inspector, id, 'report', {
          items: [
            'ENGINE',
            'BODYWORK_PAINT',
            'SUSPENSION_BRAKES',
            'DOCUMENTS',
          ].map((item) => ({ item, result: 'OK' })),
          conclusion: 'Carro em bom estado geral, vale a compra.',
        });
      }
      await setStartsAt(id, new Date(clock.now().getTime() + 12 * HOUR_MS));
      // Com o acceptedAt antigo, só o status deixa o agendamento de fora.
      const appointment = await prisma.appointment.update({
        where: { id },
        data: { acceptedAt: new Date(clock.now().getTime() - 2 * DAY_MS) },
      });

      await expect(enqueue()).resolves.toBe(0);

      expect(appointment.status).toBe(status);
      expect(await reminders()).toEqual([]);
    },
  );

  it('cancelada depois de entrar na fila: os três lembretes viram SKIPPED, e o aviso de cancelamento sai', async () => {
    const { id, startsAt } = await confirmed();
    before(startsAt, DAY_MS);
    await enqueue();
    await act(buyer, id, 'cancel');

    await run();

    expect(await statuses()).toEqual(['SKIPPED', 'SKIPPED', 'SKIPPED']);
    expect(sender.sent.map((email) => email.subject)).toEqual([
      'Avaliação cancelada',
      'Avaliação cancelada',
    ]);
  });

  it.each([
    ['no instante do startsAt', 'SKIPPED', 0, 0],
    ['1 ms antes do startsAt', 'SENT', 1, 3],
  ])('na fila e só enviado %s: %s', async (_when, expected, msBefore, sent) => {
    const { startsAt } = await confirmed();
    before(startsAt, DAY_MS);
    await enqueue();
    before(startsAt, msBefore);

    await run();

    expect(await statuses()).toEqual([expected, expected, expected]);
    expect(sender.sent).toHaveLength(sent);
  });
});
