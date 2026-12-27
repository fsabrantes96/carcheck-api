import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppointmentExpiryService } from '../src/appointments/appointment-expiry.service.js';
import { enqueueEmail } from '../src/email/email-queue.js';
import type { EmailKind } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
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

/** A fila de e-mails gravada pelas rotas, com o envio desligado. */
describe('Fila de e-mails (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let seller: TestUser;
  let buyer: TestUser;
  let inspector: TestInspector;
  let listingId: string;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await resetDatabase(app);
    seller = await registerAndLogin(app, 'vendedor@x.com', 'Vera Vendedora');
    buyer = await registerAndLogin(app, 'comprador@x.com', 'Bruno Comprador');
    inspector = await verifiedInspector(app, 'avaliador@x.com', 'Ivo');
    const listing = await request(app.getHttpServer())
      .post('/listings')
      .set(auth(seller))
      .send(listingPayload())
      .expect(201);
    listingId = (listing.body as { id: string }).id;
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });

  function requestAppointment() {
    return request(app.getHttpServer())
      .post('/appointments')
      .set(auth(buyer))
      .send({
        listingId,
        inspectorProfileId: inspector.profileId,
        startsAt: hoursFromNow(72),
      });
  }

  async function createRequest(): Promise<string> {
    const res = await requestAppointment().expect(201);
    return (res.body as { id: string }).id;
  }

  const sellerAccept = (id: string) =>
    request(app.getHttpServer())
      .post(`/appointments/${id}/seller-accept`)
      .set(auth(seller));

  const queue = () =>
    prisma.emailMessage.findMany({
      select: {
        kind: true,
        status: true,
        userId: true,
        appointmentId: true,
        attempts: true,
      },
      orderBy: { kind: 'asc' },
    });

  const pending = (kind: string, userId: string, appointmentId: string) => ({
    kind,
    status: 'PENDING',
    userId,
    appointmentId,
    attempts: 0,
  });

  it('o pedido novo grava o aviso ao vendedor, mesmo com o envio desligado', async () => {
    const id = await createRequest();

    expect(await queue()).toEqual([
      pending('SELLER_REQUEST_PENDING', seller.id, id),
    ]);
  });

  it('a aprovação grava o aviso ao avaliador', async () => {
    const id = await createRequest();

    await approveAsSeller(app, seller, id);

    expect(await queue()).toEqual([
      pending('SELLER_REQUEST_PENDING', seller.id, id),
      pending('INSPECTOR_REQUEST_PENDING', inspector.id, id),
      pending('REQUEST_APPROVED', buyer.id, id),
    ]);
  });

  it('o pedido recusado com 409 não grava outro aviso', async () => {
    await createRequest();

    await requestAppointment().expect(409);

    expect(await queue()).toHaveLength(1);
  });

  it('a segunda aprovação (409) não grava outro aviso', async () => {
    const id = await createRequest();
    await approveAsSeller(app, seller, id);

    await sellerAccept(id).expect(409);

    expect(await queue()).toHaveLength(3);
  });

  it('duas aprovações simultâneas gravam um aviso só', async () => {
    const id = await createRequest();

    const responses = await Promise.all([sellerAccept(id), sellerAccept(id)]);

    expect(responses.map((res) => res.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    expect(
      await prisma.emailMessage.count({
        where: { kind: 'INSPECTOR_REQUEST_PENDING' },
      }),
    ).toBe(1);
  });

  it('o mesmo aviso posto duas vezes deixa uma linha só, sem erro e sem mudar a primeira', async () => {
    const id = await createRequest();
    const before = await prisma.emailMessage.findMany();

    await enqueueEmail(
      prisma,
      {
        kind: 'SELLER_REQUEST_PENDING',
        userId: seller.id,
        appointmentId: id,
      },
      new Date('2031-01-01T00:00:00.000Z'),
    );

    expect(before).toHaveLength(1);
    expect(await prisma.emailMessage.findMany()).toEqual(before);
  });

  describe('o CHECK do agendamento no aviso', () => {
    const data = () => ({
      userId: buyer.id,
      nextAttemptAt: new Date(),
      createdAt: new Date(),
    });

    it('recusa o aviso de senha trocada com agendamento', async () => {
      const id = await createRequest();

      await expect(
        prisma.emailMessage.create({
          data: { ...data(), kind: 'PASSWORD_CHANGED', appointmentId: id },
        }),
      ).rejects.toThrow('EmailMessage_appointment_chk');
    });

    it('recusa o aviso de agendamento sem agendamento', async () => {
      await expect(
        prisma.emailMessage.create({
          data: { ...data(), kind: 'REPORT_READY' },
        }),
      ).rejects.toThrow('EmailMessage_appointment_chk');
    });

    it('aceita dois avisos de senha trocada da mesma conta', async () => {
      const notice = { kind: 'PASSWORD_CHANGED', userId: buyer.id } as const;

      await enqueueEmail(prisma, notice, new Date());
      await enqueueEmail(prisma, notice, new Date());

      expect(await prisma.emailMessage.count()).toBe(2);
    });

    it.each([
      'INSPECTOR_PROFILE_PENDING',
      'INSPECTOR_PROFILE_VERIFIED',
    ] as const)('recusa o aviso %s com agendamento', async (kind) => {
      const id = await createRequest();

      await expect(
        prisma.emailMessage.create({
          data: { ...data(), kind, appointmentId: id },
        }),
      ).rejects.toThrow('EmailMessage_appointment_chk');
    });

    it.each([
      'INSPECTOR_PROFILE_PENDING',
      'INSPECTOR_PROFILE_VERIFIED',
    ] as const)('aceita o aviso %s sem agendamento', async (kind) => {
      await enqueueEmail(prisma, { kind, userId: buyer.id }, new Date());

      expect(await prisma.emailMessage.count({ where: { kind } })).toBe(1);
    });
  });

  const reportBody = {
    items: ['ENGINE', 'BODYWORK_PAINT', 'SUSPENSION_BRAKES', 'DOCUMENTS'].map(
      (item) => ({ item, result: 'OK' }),
    ),
    conclusion: 'Carro em bom estado geral, vale a compra.',
  };

  /** Leva o horário para o passado, para o laudo já poder ser enviado. */
  async function startInThePast(id: string): Promise<void> {
    await prisma.appointment.update({
      where: { id },
      data: {
        startsAt: new Date(Date.now() - 2 * 3_600_000),
        endsAt: new Date(Date.now() - 3_600_000),
      },
    });
  }

  const act = (user: TestUser, id: string, action: string, body?: object) =>
    request(app.getHttpServer())
      .post(`/appointments/${id}/${action}`)
      .set(auth(user))
      .send(body);

  const ACTIONS = {
    'seller-decline': {
      prepare: () => Promise.resolve(),
      run: (id: string) => act(seller, id, 'seller-decline'),
      notices: () => [['APPOINTMENT_DECLINED', buyer.id]],
    },
    accept: {
      prepare: async (id: string) => {
        await approveAsSeller(app, seller, id);
      },
      run: (id: string) => act(inspector, id, 'accept'),
      notices: () => [
        ['APPOINTMENT_CONFIRMED', buyer.id],
        ['APPOINTMENT_CONFIRMED', seller.id],
      ],
    },
    decline: {
      prepare: async (id: string) => {
        await approveAsSeller(app, seller, id);
      },
      run: (id: string) => act(inspector, id, 'decline'),
      notices: () => [
        ['APPOINTMENT_DECLINED', buyer.id],
        ['APPOINTMENT_DECLINED', seller.id],
      ],
    },
    report: {
      prepare: async (id: string) => {
        await approveAsSeller(app, seller, id);
        await act(inspector, id, 'accept').expect(200);
        await startInThePast(id);
      },
      run: (id: string) => act(inspector, id, 'report', reportBody),
      notices: () => [['REPORT_READY', buyer.id]],
    },
  };
  const NAMES = Object.keys(ACTIONS) as (keyof typeof ACTIONS)[];

  /** Os avisos da ação testada; a confirmação anterior ao laudo fica de fora. */
  const noticesOf = (name: keyof typeof ACTIONS) =>
    prisma.emailMessage.findMany({
      where: {
        kind: {
          in: ACTIONS[name].notices().map(([kind]) => kind as EmailKind),
        },
      },
      select: {
        kind: true,
        status: true,
        userId: true,
        appointmentId: true,
        attempts: true,
      },
    });

  async function expectNotices(name: keyof typeof ACTIONS, id: string) {
    const expected = ACTIONS[name]
      .notices()
      .map(([kind, userId]) => pending(kind, userId, id));
    const rows = await noticesOf(name);

    expect(rows).toHaveLength(expected.length);
    expect(rows).toEqual(expect.arrayContaining(expected));
  }

  describe('avisos de resultado e de laudo', () => {
    it.each(NAMES)('%s grava os avisos a quem não agiu', async (name) => {
      const id = await createRequest();
      await ACTIONS[name].prepare(id);

      await ACTIONS[name].run(id).expect(200);

      await expectNotices(name, id);
    });

    it.each(NAMES)(
      'dois %s simultâneos não duplicam os avisos',
      async (name) => {
        const id = await createRequest();
        await ACTIONS[name].prepare(id);

        const responses = await Promise.all([
          ACTIONS[name].run(id),
          ACTIONS[name].run(id),
        ]);

        expect(
          responses.map((res) => res.status).sort((a, b) => a - b),
        ).toEqual([200, 409]);
        await expectNotices(name, id);
      },
    );
  });

  type Stage = 'AWAITING_SELLER' | 'REQUESTED' | 'ACCEPTED';
  type Who = 'buyer' | 'seller' | 'inspector';

  const userOf = (who: Who): TestUser => ({ buyer, seller, inspector })[who];

  /** Leva o agendamento recém-pedido até a etapa. */
  async function advanceTo(id: string, stage: Stage): Promise<void> {
    if (stage === 'AWAITING_SELLER') return;
    await approveAsSeller(app, seller, id);
    if (stage === 'ACCEPTED') await act(inspector, id, 'accept').expect(200);
  }

  async function createAt(stage: Stage): Promise<string> {
    const id = await createRequest();
    await advanceTo(id, stage);
    return id;
  }

  /** As linhas de um kind, como [destinatário, agendamento], em ordem estável. */
  async function noticesOfKind(kind: string): Promise<string[]> {
    const rows = await prisma.emailMessage.findMany({
      where: { kind: kind as EmailKind },
    });
    return rows.map((row) => `${row.userId} ${row.appointmentId}`).sort();
  }

  const expected = (id: string, who: Who[]) =>
    who.map((each) => `${userOf(each).id} ${id}`).sort();

  const load = (id: string) =>
    prisma.appointment.findUniqueOrThrow({ where: { id } });

  async function overdue(id: string): Promise<void> {
    await prisma.appointment.update({
      where: { id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
  }

  const expireDue = () =>
    app.get(AppointmentExpiryService).expireDue(new Date());

  describe('avisos de cancelamento', () => {
    it.each<[Stage, Who, Who[]]>([
      ['AWAITING_SELLER', 'buyer', []],
      ['AWAITING_SELLER', 'inspector', ['buyer']],
      ['REQUESTED', 'buyer', ['seller']],
      ['REQUESTED', 'seller', ['buyer']],
      ['REQUESTED', 'inspector', ['buyer', 'seller']],
      ['ACCEPTED', 'buyer', ['seller', 'inspector']],
      ['ACCEPTED', 'seller', ['buyer', 'inspector']],
      ['ACCEPTED', 'inspector', ['buyer', 'seller']],
    ])('em %s, cancelado por %s, avisa %j', async (stage, who, notified) => {
      const id = await createAt(stage);

      await act(userOf(who), id, 'cancel').expect(200);

      expect((await load(id)).status).toBe('CANCELLED');
      expect(await noticesOfKind('APPOINTMENT_CANCELLED')).toEqual(
        expected(id, notified),
      );
    });

    it('o cancelamento recusado com 409 não grava aviso', async () => {
      const id = await createRequest();

      await act(seller, id, 'cancel').expect(409);

      expect(await noticesOfKind('APPOINTMENT_CANCELLED')).toEqual([]);
    });

    it('dois cancelamentos simultâneos não duplicam os avisos', async () => {
      const id = await createAt('ACCEPTED');

      const responses = await Promise.all([
        act(buyer, id, 'cancel'),
        act(buyer, id, 'cancel'),
      ]);

      expect(responses.map((res) => res.status).sort((a, b) => a - b)).toEqual([
        200, 409,
      ]);
      expect(await noticesOfKind('APPOINTMENT_CANCELLED')).toEqual(
        expected(id, ['seller', 'inspector']),
      );
    });
  });

  const LISTING_ACTIONS = {
    pausar: () =>
      request(app.getHttpServer())
        .post(`/listings/${listingId}/pause`)
        .set(auth(seller)),
    vender: () =>
      request(app.getHttpServer())
        .post(`/listings/${listingId}/mark-sold`)
        .set(auth(seller)),
    arquivar: () =>
      request(app.getHttpServer())
        .delete(`/listings/${listingId}`)
        .set(auth(seller)),
  };
  const LISTING_NAMES = Object.keys(
    LISTING_ACTIONS,
  ) as (keyof typeof LISTING_ACTIONS)[];

  describe('avisos de cancelamento pelo anúncio', () => {
    it.each(LISTING_NAMES)(
      '%s avisa o comprador de cada agendamento e o avaliador só do confirmado',
      async (name) => {
        const waitingSeller = { id: await createRequest(), user: buyer };
        const appointments = [waitingSeller];
        for (const [index, stage] of (
          ['REQUESTED', 'ACCEPTED'] as const
        ).entries()) {
          buyer = await registerAndLogin(app, `outro-${index}@x.com`, 'Outro');
          const id = await createAt(stage);
          appointments.push({ id, user: buyer });
        }
        const accepted = appointments[2].id;

        await LISTING_ACTIONS[name]().expect((res) => {
          expect([200, 204]).toContain(res.status);
        });

        expect(await noticesOfKind('APPOINTMENT_CANCELLED')).toEqual(
          [
            ...appointments.map(({ id, user }) => `${user.id} ${id}`),
            `${inspector.id} ${accepted}`,
          ].sort(),
        );
      },
    );
  });

  describe('avisos de vencimento', () => {
    const STAGES: [Stage, Who[]][] = [
      ['AWAITING_SELLER', ['buyer']],
      ['REQUESTED', ['buyer', 'seller']],
    ];

    it.each(STAGES)(
      'o job, num vencido em %s, avisa %j',
      async (stage, notified) => {
        const id = await createAt(stage);
        await overdue(id);

        await expect(expireDue()).resolves.toBe(1);

        expect(await noticesOfKind('APPOINTMENT_EXPIRED')).toEqual(
          expected(id, notified),
        );
      },
    );

    it.each(STAGES)(
      'a ação atrasada em %s responde 409 e deixa o EXPIRED e os avisos gravados (%j)',
      async (stage, notified) => {
        const id = await createAt(stage);
        await overdue(id);

        const res =
          stage === 'AWAITING_SELLER'
            ? await sellerAccept(id)
            : await act(inspector, id, 'accept');

        expect(res.status).toBe(409);
        expect((res.body as { code: string }).code).toBe('APPOINTMENT_EXPIRED');
        expect((await load(id)).status).toBe('EXPIRED');
        expect(await noticesOfKind('APPOINTMENT_EXPIRED')).toEqual(
          expected(id, notified),
        );
      },
    );

    it('dois expireDue simultâneos não duplicam os avisos', async () => {
      const id = await createAt('REQUESTED');
      await overdue(id);

      const counts = await Promise.all([expireDue(), expireDue()]);

      expect(counts.sort((a, b) => a - b)).toEqual([0, 1]);
      expect(await noticesOfKind('APPOINTMENT_EXPIRED')).toEqual(
        expected(id, ['buyer', 'seller']),
      );
    });
  });

  describe('quando a gravação da fila falha no banco', () => {
    beforeEach(async () => {
      await prisma.$executeRawUnsafe(
        `CREATE OR REPLACE FUNCTION e2e_fail_email() RETURNS trigger LANGUAGE plpgsql
         AS $$ BEGIN RAISE EXCEPTION 'falha proposital da fila'; END $$`,
      );
    });

    afterEach(async () => {
      await prisma.$executeRawUnsafe(
        `DROP TRIGGER IF EXISTS e2e_fail_email ON "EmailMessage"`,
      );
      await prisma.$executeRawUnsafe(
        `DROP FUNCTION IF EXISTS e2e_fail_email()`,
      );
    });

    const breakQueue = () =>
      prisma.$executeRawUnsafe(
        `CREATE TRIGGER e2e_fail_email BEFORE INSERT ON "EmailMessage"
         FOR EACH ROW EXECUTE FUNCTION e2e_fail_email()`,
      );

    it.each(NAMES)('%s não grava o estado nem o laudo', async (name) => {
      const id = await createRequest();
      await ACTIONS[name].prepare(id);
      const before = await prisma.appointment.findUniqueOrThrow({
        where: { id },
      });
      await breakQueue();

      await ACTIONS[name].run(id).expect(500);

      expect(
        await prisma.appointment.findUniqueOrThrow({ where: { id } }),
      ).toEqual(before);
      expect(await prisma.inspectionReport.count()).toBe(0);
    });

    it('o cancelamento é desfeito', async () => {
      const id = await createAt('ACCEPTED');
      const before = await load(id);
      await breakQueue();

      await act(buyer, id, 'cancel').expect(500);

      expect(await load(id)).toEqual(before);
    });

    it.each(LISTING_NAMES)(
      '%s o anúncio é desfeito, com o agendamento',
      async (name) => {
        const id = await createAt('REQUESTED');
        const before = await load(id);
        await breakQueue();

        await LISTING_ACTIONS[name]().expect(500);

        expect(await load(id)).toEqual(before);
        expect(
          (
            await prisma.listing.findUniqueOrThrow({
              where: { id: listingId },
            })
          ).status,
        ).toBe('ACTIVE');
      },
    );

    it('o vencimento pelo job é desfeito e o erro sobe', async () => {
      const id = await createRequest();
      await overdue(id);
      const before = await load(id);
      await breakQueue();

      await expect(expireDue()).rejects.toThrow();

      expect(await load(id)).toEqual(before);
    });

    it('o vencimento por uma ação atrasada é desfeito (500, não 409)', async () => {
      const id = await createRequest();
      await overdue(id);
      const before = await load(id);
      await breakQueue();

      await sellerAccept(id).expect(500);

      expect(await load(id)).toEqual(before);
    });

    it('o pedido não é criado', async () => {
      await breakQueue();

      await requestAppointment().expect(500);

      expect(await prisma.appointment.count()).toBe(0);
    });

    it('a aprovação não muda o estado do agendamento', async () => {
      const id = await createRequest();
      const before = await prisma.appointment.findUniqueOrThrow({
        where: { id },
      });
      await breakQueue();

      await sellerAccept(id).expect(500);

      expect(
        await prisma.appointment.findUniqueOrThrow({ where: { id } }),
      ).toEqual(before);
    });
  });
});
