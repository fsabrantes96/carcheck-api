import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { CLOCK } from '../src/common/clock/clock.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { FakeClock } from './support/fake-clock.js';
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

/**
 * Prazos do agendamento com o relógio da aplicação controlado (FakeClock no
 * lugar do CLOCK). Os horários são calculados a partir de clock.now(), não do
 * relógio real; o JWT continua usando a hora real, o que não interfere.
 */
describe('Appointments: prazos (e2e com FakeClock)', () => {
  const START = '2030-01-01T12:00:00.000Z';
  const ADDRESS = 'Rua das Flores, 123, Boituva/SP';
  const EXPIRED_MESSAGE = 'O prazo para esta ação expirou';

  let app: INestApplication<App>;
  let prisma: PrismaService;
  let clock: FakeClock;
  let seller: TestUser;
  let buyer: TestUser;
  let inspector: TestInspector;
  let listingId: string;

  beforeAll(async () => {
    clock = new FakeClock(START);
    app = await createTestApp({
      configure: (b) => b.overrideProvider(CLOCK).useValue(clock),
    });
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    clock.set(START);
    await resetDatabase(app);
    seller = await registerAndLogin(app, 'vendedor@x.com', 'Vera Vendedora');
    buyer = await registerAndLogin(app, 'comprador@x.com', 'Bruno Comprador');
    inspector = await verifiedInspector(
      app,
      'avaliador@x.com',
      'Ivo Avaliador',
    );
    const listing = await request(app.getHttpServer())
      .post('/listings')
      .set(auth(seller))
      .send(listingPayload())
      .expect(201);
    listingId = listing.body.id;
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  function auth(user: TestUser) {
    return { Authorization: `Bearer ${user.token}` };
  }

  function requestAs(user: TestUser, startsAt: string) {
    return request(app.getHttpServer())
      .post('/appointments')
      .set(auth(user))
      .send({ listingId, inspectorProfileId: inspector.profileId, startsAt });
  }

  function act(user: TestUser, id: string, action: string) {
    return request(app.getHttpServer())
      .post(`/appointments/${id}/${action}`)
      .set(auth(user))
      .send({});
  }

  /**
   * Pedido para daqui a 72h (longe do início, para o prazo ser a janela de
   * 24h), ainda aguardando o vendedor.
   */
  async function awaitingSeller(user: TestUser = buyer): Promise<string> {
    const res = await requestAs(user, hoursFromNow(72, clock.now())).expect(
      201,
    );
    return res.body.id;
  }

  /** Pedido aprovado pelo vendedor agora: o prazo do avaliador começa agora. */
  async function requested(user: TestUser = buyer): Promise<string> {
    const id = await awaitingSeller(user);
    await approveAsSeller(app, seller, id);
    return id;
  }

  /** Nenhuma rota leva a AWAITING_PAYMENT: o estado é posto direto no banco. */
  async function setAwaitingPayment(id: string): Promise<void> {
    await prisma.appointment.update({
      where: { id },
      data: {
        status: 'AWAITING_PAYMENT',
        meetingAddress: ADDRESS,
        confirmedAt: clock.now(),
        expiresAt: new Date(clock.now().getTime() + 30 * 60_000),
      },
    });
  }

  async function expectExpiredBySystem(id: string): Promise<void> {
    const saved = await prisma.appointment.findUniqueOrThrow({ where: { id } });
    expect(saved).toMatchObject({ status: 'EXPIRED', endedBy: 'SYSTEM' });
    expect(saved.endedAt?.toISOString()).toBe(clock.now().toISOString());
  }

  it('o pedido nasce com prazo de 24h para o vendedor', async () => {
    const id = await awaitingSeller();

    const saved = await prisma.appointment.findUniqueOrThrow({ where: { id } });

    expect(saved.status).toBe('AWAITING_SELLER');
    expect(saved.expiresAt?.toISOString()).toBe(
      hoursFromNow(24, new Date(START)),
    );
  });

  it('seller-accept 24h01 depois do pedido responde 409 "prazo expirou" e grava EXPIRED (endedBy SYSTEM)', async () => {
    const id = await awaitingSeller();
    clock.advanceMinutes(24 * 60 + 1);

    const res = await act(seller, id, 'seller-accept').expect(409);

    expect(res.body.message).toBe(EXPIRED_MESSAGE);
    await expectExpiredBySystem(id);
  });

  it('seller-accept 23h59 depois do pedido aprova, e o prazo do avaliador é de 24h a partir da aprovação', async () => {
    const id = await awaitingSeller();
    clock.advanceMinutes(24 * 60 - 1);

    const res = await act(seller, id, 'seller-accept').expect(200);

    expect(res.body.status).toBe('REQUESTED');
    expect(res.body.expiresAt).toBe(hoursFromNow(24, clock.now()));
  });

  it('o avaliador ainda aceita depois do prazo original do vendedor, dentro das 24h contadas da aprovação', async () => {
    const id = await awaitingSeller();
    clock.advanceHours(20);
    await approveAsSeller(app, seller, id);
    clock.advanceHours(5); // 25h depois do pedido, 5h depois da aprovação

    const res = await act(inspector, id, 'accept').expect(200);

    expect(res.body.status).toBe('ACCEPTED');
  });

  it('accept 24h01 depois da aprovação responde 409 "prazo expirou" e grava EXPIRED (endedBy SYSTEM)', async () => {
    const id = await requested();
    clock.advanceMinutes(24 * 60 + 1);

    const res = await act(inspector, id, 'accept').expect(409);

    expect(res.body.message).toBe(EXPIRED_MESSAGE);
    await expectExpiredBySystem(id);
  });

  it('cancel 24h01 depois do aceite responde 200: o ACCEPTED não vence', async () => {
    const id = await requested();
    clock.advanceHours(1);
    await act(inspector, id, 'accept').expect(200);
    clock.advanceMinutes(24 * 60 + 1);

    const res = await act(buyer, id, 'cancel');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'CANCELLED', endedBy: 'BUYER' });
  });

  it('cancel de um AWAITING_PAYMENT antigo, 31 min depois, responde 409 e grava EXPIRED', async () => {
    const id = await requested();
    await act(inspector, id, 'accept').expect(200);
    await setAwaitingPayment(id);
    clock.advanceMinutes(31);

    const res = await act(buyer, id, 'cancel').expect(409);

    expect(res.body.message).toBe(EXPIRED_MESSAGE);
    await expectExpiredBySystem(id);
  });

  it('accept 23h59 depois da aprovação ainda é aceito', async () => {
    const id = await requested();
    clock.advanceMinutes(24 * 60 - 1);

    const res = await act(inspector, id, 'accept').expect(200);

    expect(res.body.status).toBe('ACCEPTED');
  });

  it('24h01 depois do aceite, um pedido novo no mesmo horário é recusado na criação: 409 SLOT_UNAVAILABLE', async () => {
    const startsAt = hoursFromNow(96, clock.now());
    const first = await requestAs(buyer, startsAt).expect(201);
    await approveAsSeller(app, seller, first.body.id);
    await act(inspector, first.body.id, 'accept').expect(200);
    clock.advanceMinutes(24 * 60 + 1);
    const other = await registerAndLogin(app, 'outro@x.com', 'Otto Comprador');

    const res = await requestAs(other, startsAt);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('SLOT_UNAVAILABLE');
    expect(await prisma.appointment.count()).toBe(1);
  });

  it('24h01 depois do aceite, o ACCEPTED barra outro aceite no mesmo horário e não é expirado por ele', async () => {
    const first = await requestAs(buyer, hoursFromNow(72, clock.now())).expect(
      201,
    );
    await approveAsSeller(app, seller, first.body.id);
    await act(inspector, first.body.id, 'accept').expect(200);
    clock.advanceMinutes(24 * 60 + 1);
    const other = await registerAndLogin(app, 'outro@x.com', 'Otto Comprador');
    const second = await requestAs(other, hoursFromNow(96, clock.now())).expect(
      201,
    );
    await approveAsSeller(app, seller, second.body.id);
    // A criação recusaria o horário ocupado: ele é igualado direto no banco.
    const { startsAt, endsAt } = await prisma.appointment.findUniqueOrThrow({
      where: { id: first.body.id },
    });
    await prisma.appointment.update({
      where: { id: second.body.id },
      data: { startsAt, endsAt },
    });

    const res = await act(inspector, second.body.id, 'accept');

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('SLOT_UNAVAILABLE');
    const saved = await prisma.appointment.findUniqueOrThrow({
      where: { id: first.body.id },
    });
    expect(saved).toMatchObject({ status: 'ACCEPTED', endedBy: null });
  });

  it('um AWAITING_PAYMENT vencido do mesmo avaliador não impede outro aceite no mesmo horário (o accept o expira)', async () => {
    const startsAt = hoursFromNow(72, clock.now());
    const first = await requestAs(buyer, startsAt).expect(201);
    await approveAsSeller(app, seller, first.body.id);
    await act(inspector, first.body.id, 'accept').expect(200);
    await setAwaitingPayment(first.body.id);
    clock.advanceMinutes(31);
    const other = await registerAndLogin(app, 'outro@x.com', 'Otto Comprador');
    const second = await requestAs(other, startsAt).expect(201);
    await approveAsSeller(app, seller, second.body.id);

    const res = await act(inspector, second.body.id, 'accept');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ACCEPTED');
    await expectExpiredBySystem(first.body.id);
  });
});
