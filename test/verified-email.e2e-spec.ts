import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AccountLinkDispatchService } from '../src/account-links/account-link-dispatch.service.js';
import { CLOCK } from '../src/common/clock/clock.js';
import { EMAIL_CONFIG } from '../src/config/email-config.js';
import { EMAIL_SENDER } from '../src/email/email-sender.js';
import type { AppointmentStatus } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { FakeClock } from './support/fake-clock.js';
import { FakeEmailSender } from './support/fake-email-sender.js';
import {
  completeAccount,
  hoursFromNow,
  inspectorProfilePayload,
  listingPayload,
  registerAndLogin,
  verifiedInspector,
} from './support/fixtures.js';
import type { TestInspector, TestUser } from './support/fixtures.js';
import { sessionTokenFrom } from './support/session-token.js';
import {
  closeTestApp,
  createTestApp,
  resetDatabase,
} from './support/test-app.js';

const START = '2030-01-01T12:00:00.000Z';
const DAY = 24 * 3_600_000;
const NOT_VERIFIED = {
  statusCode: 403,
  code: 'EMAIL_NOT_VERIFIED',
  message: 'Confirme o seu e-mail para continuar.',
};
const LIMIT = {
  statusCode: 429,
  code: 'APPOINTMENT_DAILY_LIMIT',
  message:
    'Você já fez 10 pedidos de avaliação nas últimas 24 horas. Tente de novo mais tarde.',
};

/** O bloqueio sem e-mail confirmado e o limite de pedidos por conta. */
describe('E-mail confirmado e limite de pedidos (e2e)', () => {
  const clock = new FakeClock();
  const sender = new FakeEmailSender();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let dispatch: AccountLinkDispatchService;
  let seller: TestUser;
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
    dispatch = app.get(AccountLinkDispatchService);
  });

  beforeEach(async () => {
    clock.set(START);
    sender.reset();
    await resetDatabase(app);
    seller = await registerAndLogin(app, 'vendedor@x.com', 'Vera Vendedora');
    inspector = await verifiedInspector(app, 'avaliador@x.com');
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  const server = () => request(app.getHttpServer());
  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
  const unconfirmed = () =>
    registerAndLogin(app, 'maria@x.com', 'Maria', { emailVerified: false });

  const publish = (user: TestUser, body: object = listingPayload()) =>
    server().post('/listings').set(auth(user)).send(body);
  const becomeInspector = (
    user: TestUser,
    body: object = inspectorProfilePayload,
  ) => server().post('/inspectors/me').set(auth(user)).send(body);

  async function sellerListing(): Promise<string> {
    const res = await publish(seller).expect(201);
    return (res.body as { id: string }).id;
  }

  const requestBody = (listingId: string) => ({
    listingId,
    inspectorProfileId: inspector.profileId,
    startsAt: hoursFromNow(72, clock.now()),
  });
  const ask = (user: TestUser, body: object) =>
    server().post('/appointments').set(auth(user)).send(body);

  const written = async () => ({
    listings: await prisma.listing.count(),
    appointments: await prisma.appointment.count(),
    profiles: await prisma.inspectorProfile.count(),
    emails: await prisma.emailMessage.count(),
    users: await prisma.user.findMany({
      orderBy: { email: 'asc' },
      select: { roles: true },
    }),
  });

  /** O código do último e-mail com o link daquele caminho. */
  async function linkToken(path: string): Promise<string> {
    await dispatch.dispatchDue(clock.now());
    const pattern = new RegExp(`/${path}#codigo=([A-Za-z0-9_-]+)`);
    const match = sender.sent
      .map((email) => pattern.exec(email.text))
      .findLast((found) => found !== null);
    expect(match).toBeDefined();
    return match?.[1] ?? '';
  }

  describe('sem o e-mail confirmado', () => {
    it.each(['válido', 'inválido'])(
      'publicar, pedir avaliação e virar avaliador dão 403 com corpo %s, sem gravar nada',
      async (kind) => {
        const user = await unconfirmed();
        const listingId = await sellerListing();
        const valid = kind === 'válido';
        const before = await written();

        const responses = [
          await publish(user, valid ? listingPayload() : { extra: 1 }),
          await ask(user, valid ? requestBody(listingId) : { extra: 1 }),
          await becomeInspector(
            user,
            valid ? inspectorProfilePayload : { extra: 1 },
          ),
        ];

        for (const res of responses) {
          expect(res.status).toBe(403);
          expect(res.body).toMatchObject(NOT_VERIFIED);
        }
        expect(await written()).toEqual(before);
      },
    );

    it.each(['/listings', '/appointments', '/inspectors/me'])(
      'POST %s sem login continua 401',
      async (path) => {
        const res = await server().post(path).send({}).expect(401);

        expect(res.body.code).toBe('UNAUTHENTICATED');
      },
    );

    it('continua lendo anúncios, abrindo o /auth/me, listando o que é seu e pedindo outro link', async () => {
      const user = await unconfirmed();
      const listingId = await sellerListing();

      await server().get('/listings').set(auth(user)).expect(200);
      await server().get(`/listings/${listingId}`).set(auth(user)).expect(200);
      await server().get('/auth/me').set(auth(user)).expect(200);
      await server().get('/listings/mine').set(auth(user)).expect(200);
      await server().get('/appointments').set(auth(user)).expect(200);
      clock.advanceMinutes(1);
      await server()
        .post('/auth/email-verification/request')
        .set(auth(user))
        .expect(204);
    });
  });

  describe('depois de confirmar', () => {
    it('pelo link, o mesmo login ainda precisa completar a conta para publicar, pedir avaliação e virar avaliador', async () => {
      const user = await unconfirmed();
      const listingId = await sellerListing();
      await publish(user).expect(403);
      const token = await linkToken('confirmar-email');

      await server()
        .post('/auth/email-verification/confirm')
        .set(auth(user))
        .send({ token })
        .expect(204);

      const incomplete = await publish(user);
      expect(incomplete.status).toBe(403);
      expect(incomplete.body.code).toBe('ACCOUNT_INCOMPLETE');
      await completeAccount(app, user.id);

      await publish(user).expect(201);
      await ask(user, requestBody(listingId)).expect(201);
      await becomeInspector(user).expect(201);
    });

    it('pela troca de senha por link, um login novo da conta completa já publica', async () => {
      const user = await unconfirmed();
      const password = 'senha-nova-98765';
      await server()
        .post('/auth/password-reset/request')
        .send({ email: user.email })
        .expect(204);
      const token = await linkToken('nova-senha');
      await server()
        .post('/auth/password-reset/confirm')
        .send({ token, password })
        .expect(204);

      const login = await server()
        .post('/auth/login')
        .send({ email: user.email, password })
        .expect(200);
      await completeAccount(app, user.id);

      await publish({ ...user, token: sessionTokenFrom(login) }).expect(201);
    });
  });

  describe('limite de pedidos por conta', () => {
    let buyer: TestUser;
    let listingId: string;

    beforeEach(async () => {
      buyer = await registerAndLogin(app, 'comprador@x.com', 'Bruno');
      listingId = await sellerListing();
    });

    /** Grava pedidos antigos direto no banco. */
    async function seed(
      count: number,
      overrides: {
        buyerId?: string;
        sellerId?: string;
        inspectorUserId?: string;
        status?: AppointmentStatus;
        createdAt?: Date;
      } = {},
    ): Promise<void> {
      const startsAt = new Date(hoursFromNow(72, clock.now()));
      const status = overrides.status ?? 'CANCELLED';
      await prisma.appointment.createMany({
        data: Array.from({ length: count }, () => ({
          listingId,
          buyerId: buyer.id,
          sellerId: seller.id,
          inspectorUserId: inspector.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 3_600_000),
          priceCents: 15000,
          platformFeeBps: 1000,
          platformFeeCents: 1500,
          inspectorPayoutCents: 13500,
          endedBy:
            status === 'EXPIRED' ? ('SYSTEM' as const) : ('BUYER' as const),
          endedAt: clock.now(),
          createdAt: new Date(clock.now().getTime() - 60_000),
          ...overrides,
          status,
        })),
      });
    }

    const emails = () => prisma.emailMessage.count();

    it('aceita o décimo e recusa o décimo primeiro, sem pedido e sem e-mail na fila', async () => {
      await seed(9);
      await ask(buyer, requestBody(listingId)).expect(201);
      const other = await sellerListing();
      const before = { requests: 10, emails: await emails() };

      const res = await ask(buyer, requestBody(other)).expect(429);

      expect(res.body).toMatchObject(LIMIT);
      expect({
        requests: await prisma.appointment.count(),
        emails: await emails(),
      }).toEqual(before);
    });

    it('conta os pedidos cancelados, recusados e vencidos', async () => {
      await seed(4, { status: 'CANCELLED' });
      await seed(3, { status: 'DECLINED' });
      await seed(3, { status: 'EXPIRED' });

      const res = await ask(buyer, requestBody(listingId)).expect(429);

      expect(res.body).toMatchObject(LIMIT);
    });

    it('não conta os de outro comprador nem os que a conta recebeu como vendedora ou avaliadora', async () => {
      const other = await registerAndLogin(app, 'outro@x.com', 'Olga');
      await seed(10, { buyerId: other.id });
      await seed(10, { buyerId: other.id, sellerId: buyer.id });
      await seed(10, { buyerId: other.id, inspectorUserId: buyer.id });

      await ask(buyer, requestBody(listingId)).expect(201);
    });

    it('recusa 1 ms antes de o mais antigo completar 24 horas e aceita no instante exato', async () => {
      const oldest = clock.now();
      await seed(1, { createdAt: oldest });
      await seed(9, { createdAt: new Date(oldest.getTime() + 3_600_000) });
      clock.set(new Date(oldest.getTime() + DAY - 1));
      const body = requestBody(listingId);

      const res = await ask(buyer, body).expect(429);

      expect(res.body).toMatchObject(LIMIT);
      clock.set(new Date(oldest.getTime() + DAY));
      await ask(buyer, body).expect(201);
    });

    it('o pedido aceito é gravado com a hora do CLOCK', async () => {
      const res = await ask(buyer, requestBody(listingId)).expect(201);

      const saved = await prisma.appointment.findUniqueOrThrow({
        where: { id: (res.body as { id: string }).id },
      });
      expect(saved.createdAt).toEqual(clock.now());
    });

    it('com 9 pedidos, dois simultâneos em anúncios diferentes dão um 201 e um 429', async () => {
      await seed(9);
      const other = await sellerListing();

      let results: Promise<request.Response[]> | undefined;
      // SHARE deixa contar e segura as gravações: sem o lock no comprador, os
      // dois contariam 9 antes de qualquer um gravar.
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`LOCK TABLE "Appointment" IN SHARE MODE`;
        results = Promise.all([
          ask(buyer, requestBody(listingId)),
          ask(buyer, requestBody(other)),
        ]);
        await vi.waitFor(
          async () => {
            // Fora da transação: dentro dela o pg_stat_activity é um retrato fixo.
            const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
              SELECT count(*)::int AS "waiting" FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'`;
            expect(waiting).toBe(2);
          },
          { timeout: 3000 },
        );
      });

      const responses = (await results) ?? [];
      expect(responses.map((res) => res.status).sort((a, b) => a - b)).toEqual([
        201, 429,
      ]);
      expect(responses.find((res) => res.status === 429)?.body).toMatchObject(
        LIMIT,
      );
      expect(await prisma.appointment.count()).toBe(10);
    });
  });
});
