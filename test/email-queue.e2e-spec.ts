import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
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

    expect(await queue()).toHaveLength(2);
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

    it('o cancelamento depois da confirmação não grava aviso novo', async () => {
      const id = await createRequest();
      await approveAsSeller(app, seller, id);
      await act(inspector, id, 'accept').expect(200);

      await act(buyer, id, 'cancel').expect(200);

      expect((await queue()).map((message) => message.kind)).toEqual([
        'SELLER_REQUEST_PENDING',
        'INSPECTOR_REQUEST_PENDING',
        'APPOINTMENT_CONFIRMED',
        'APPOINTMENT_CONFIRMED',
      ]);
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
