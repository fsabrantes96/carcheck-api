import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { CLOCK } from '../src/common/clock/clock.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { FakeClock } from './support/fake-clock.js';
import {
  approveAsSeller,
  ERROR_KEYS,
  hoursFromNow,
  inspectorProfilePayload,
  listingPayload,
  registerAndLogin,
} from './support/fixtures.js';
import type { TestInspector, TestUser } from './support/fixtures.js';
import {
  closeTestApp,
  createTestApp,
  resetDatabase,
} from './support/test-app.js';

interface Item {
  id: string;
  verified: boolean;
  upcomingAppointments: number;
  lastChange: { verified: boolean; at: string; adminName: string } | null;
}

interface Page {
  items: Item[];
  total: number;
  page: number;
  limit: number;
}

const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

describe('Verificação de avaliadores pelo administrador (e2e)', () => {
  const clock = new FakeClock();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let admin: TestUser;
  let inspector: TestInspector;

  beforeAll(async () => {
    app = await createTestApp({
      configure: (builder) => builder.overrideProvider(CLOCK).useValue(clock),
    });
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    clock.set('2030-01-01T12:00:00.000Z');
    await resetDatabase(app);
    admin = await registerAndLogin(app, 'admin@x.com', 'Ana Admin');
    await setRoles(admin, ['USER', 'ADMIN']);
    inspector = await pendingInspector('avaliador@x.com', 'Ivo Avaliador');
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  const server = () => app.getHttpServer();
  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });

  async function setRoles(user: TestUser, roles: ('USER' | 'ADMIN')[]) {
    await prisma.user.update({ where: { id: user.id }, data: { roles } });
  }

  async function pendingInspector(
    email: string,
    name = 'Avaliador de Teste',
  ): Promise<TestInspector> {
    const user = await registerAndLogin(app, email, name);
    const res = await request(server())
      .post('/inspectors/me')
      .set(auth(user))
      .send(inspectorProfilePayload)
      .expect(201);
    return { ...user, profileId: (res.body as { id: string }).id };
  }

  const list = (status: string, user: TestUser = admin) =>
    request(server()).get(`/admin/inspectors?status=${status}`).set(auth(user));

  const page = async (query: string) =>
    (
      await request(server())
        .get(`/admin/inspectors?${query}`)
        .set(auth(admin))
        .expect(200)
    ).body as Page;

  const change = (
    action: 'verify' | 'unverify',
    profileId = inspector.profileId,
    user: TestUser = admin,
  ) =>
    request(server())
      .post(`/admin/inspectors/${profileId}/${action}`)
      .set(auth(user));

  const records = () =>
    prisma.inspectorVerification.findMany({
      select: {
        profileId: true,
        adminId: true,
        verified: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });

  const verifiedNotices = () =>
    prisma.emailMessage.findMany({
      where: { kind: 'INSPECTOR_PROFILE_VERIFIED' },
      select: { userId: true, status: true, appointmentId: true },
    });

  const searchIds = async () =>
    (
      (await request(server()).get('/inspectors').expect(200)).body as Page
    ).items.map((item) => item.id);

  describe('acesso', () => {
    const ROUTES = [
      [
        'GET /admin/inspectors',
        'get',
        () => '/admin/inspectors?status=PENDING',
      ],
      [
        'POST /admin/inspectors/:id/verify',
        'post',
        () => `/admin/inspectors/${inspector.profileId}/verify`,
      ],
      [
        'POST /admin/inspectors/:id/unverify',
        'post',
        () => `/admin/inspectors/${inspector.profileId}/unverify`,
      ],
    ] as const;

    it.each(ROUTES)(
      '%s sem sessão responde 401',
      async (_name, method, url) => {
        const res = await request(server())[method](url()).expect(401);

        expect(res.body).toMatchObject({ code: 'UNAUTHENTICATED' });
      },
    );

    it.each(ROUTES)(
      '%s como USER responde 403 e não grava nada',
      async (_name, method, url) => {
        const user = await registerAndLogin(app, 'comum@x.com');

        const res = await request(server())
          [method](url())
          .set(auth(user))
          .expect(403);

        expect(res.body).toMatchObject({ code: 'FORBIDDEN' });
        expect(await records()).toEqual([]);
      },
    );

    it.each(ROUTES)(
      '%s como INSPECTOR responde 403 e não grava nada',
      async (_name, method, url) => {
        const res = await request(server())
          [method](url())
          .set(auth(inspector))
          .expect(403);

        expect(res.body).toMatchObject({ code: 'FORBIDDEN' });
        expect(await records()).toEqual([]);
      },
    );

    it('como ADMIN, as três rotas respondem 200 sem cache', async () => {
      for (const response of [
        await list('PENDING'),
        await change('verify'),
        await change('unverify'),
      ]) {
        expect(response.status).toBe(200);
        expect(response.headers['cache-control']).toBe('no-store');
      }
    });

    it('tirar a role no banco vale na requisição seguinte', async () => {
      await list('PENDING').expect(200);

      await setRoles(admin, ['USER']);

      await list('PENDING').expect(403);
      await change('verify').expect(403);
    });

    it.each(['verify', 'unverify'] as const)(
      '%s com id que não é uuid responde 400 INVALID_ID',
      async (action) => {
        const res = await change(action, 'abc').expect(400);

        expect(res.body).toMatchObject({ code: 'INVALID_ID' });
      },
    );

    it.each(['verify', 'unverify'] as const)(
      '%s de perfil que não existe responde 404 INSPECTOR_NOT_FOUND',
      async (action) => {
        const res = await change(action, UNKNOWN_ID).expect(404);

        expect(res.body).toMatchObject({ code: 'INSPECTOR_NOT_FOUND' });
        expect(Object.keys(res.body as object).sort()).toEqual(ERROR_KEYS);
      },
    );
  });

  describe('listas', () => {
    /** Três pendentes e dois verificados, com createdAt escolhido. */
    async function seed() {
      const others = [];
      for (const n of [1, 2, 3, 4])
        others.push(await pendingInspector(`a${n}@x.com`));
      const all = [inspector, ...others].map((user) => user.profileId);
      const days = [3, 1, 2, 4, 5];
      for (const [index, id] of all.entries()) {
        await prisma.inspectorProfile.update({
          where: { id },
          data: {
            createdAt: new Date(`2029-12-0${days[index]}T00:00:00.000Z`),
            verified: index >= 3,
          },
        });
      }
      return all;
    }

    it('PENDING vem do mais antigo para o mais novo', async () => {
      const [p3, p1, p2] = await seed();

      const result = await page('status=PENDING');

      expect(result.items.map((item) => item.id)).toEqual([p1, p2, p3]);
      expect(result).toMatchObject({ total: 3, page: 1, limit: 20 });
    });

    it('VERIFIED vem do mais novo para o mais antigo', async () => {
      const [, , , v4, v5] = await seed();

      const result = await page('status=VERIFIED');

      expect(result.items.map((item) => item.id)).toEqual([v5, v4]);
      expect(result.total).toBe(2);
    });

    it('com o mesmo createdAt, desempata por id', async () => {
      const second = await pendingInspector('outro@x.com');
      await prisma.inspectorProfile.updateMany({
        data: { createdAt: new Date('2029-12-01T00:00:00.000Z') },
      });

      const result = await page('status=PENDING');

      expect(result.items.map((item) => item.id)).toEqual(
        [inspector.profileId, second.profileId].sort(),
      );
    });

    it('pagina com page e limit', async () => {
      const [, , p2] = await seed();

      const result = await page('status=PENDING&page=2&limit=1');

      expect(result.items.map((item) => item.id)).toEqual([p2]);
      expect(result).toMatchObject({ total: 3, page: 2, limit: 1 });
    });

    it.each([
      '',
      'status=',
      'status=REJECTED',
      'status=PENDING&limit=51',
      'status=PENDING&page=201',
    ])('"%s" responde 400 VALIDATION_FAILED', async (query) => {
      const res = await request(server())
        .get(`/admin/inspectors?${query}`)
        .set(auth(admin))
        .expect(400);

      expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    });

    it('o item tem exatamente os campos pedidos, sem senha nem id de usuário', async () => {
      await change('verify').expect(200);
      // Sem avançar, os dois registros teriam a mesma hora, sem mais recente.
      clock.advanceHours(1);
      await change('unverify').expect(200);

      const [item] = (await page('status=PENDING')).items;

      expect(item).toStrictEqual({
        id: inspector.profileId,
        name: 'Ivo Avaliador',
        bio: inspectorProfilePayload.bio,
        specialties: inspectorProfilePayload.specialties,
        city: 'Barretos',
        state: 'SP',
        neighborhood: 'Centro',
        serviceRadiusKm: 30,
        basePriceCents: 15000,
        verified: false,
        email: 'avaliador@x.com',
        emailVerified: true,
        address: {
          street: 'Rua das Oficinas',
          number: '123',
          complement: 'Galpão 2',
          neighborhood: 'Centro',
          zipCode: '14780000',
        },
        createdAt: expect.any(String),
        upcomingAppointments: 0,
        lastChange: {
          verified: false,
          at: clock.now().toISOString(),
          adminName: 'Ana Admin',
        },
      });
    });
  });

  describe('verify e unverify', () => {
    it('verify mostra o avaliador na busca, grava o registro e põe o e-mail na fila', async () => {
      expect(await searchIds()).toEqual([]);

      const res = await change('verify').expect(200);

      expect(res.body).toMatchObject({
        id: inspector.profileId,
        verified: true,
        lastChange: {
          verified: true,
          at: clock.now().toISOString(),
          adminName: 'Ana Admin',
        },
      });
      expect(await searchIds()).toEqual([inspector.profileId]);
      expect(await records()).toEqual([
        {
          profileId: inspector.profileId,
          adminId: admin.id,
          verified: true,
          createdAt: clock.now(),
        },
      ]);
      expect(await verifiedNotices()).toEqual([
        { userId: inspector.id, status: 'PENDING', appointmentId: null },
      ]);
    });

    it('lastChange é o registro mais recente', async () => {
      await change('verify').expect(200);
      clock.advanceHours(1);

      const res = await change('unverify').expect(200);

      expect((res.body as Item).lastChange).toEqual({
        verified: false,
        at: clock.now().toISOString(),
        adminName: 'Ana Admin',
      });
      expect(await records()).toHaveLength(2);
    });

    it('um administrador pode verificar o próprio perfil, e o registro guarda quem fez', async () => {
      await setRoles(inspector, ['USER', 'ADMIN']);

      await change('verify', inspector.profileId, inspector).expect(200);

      expect(await records()).toMatchObject([{ adminId: inspector.id }]);
    });

    it('unverify tira da busca, não muda o ACCEPTED e o aceite do pedido aberto dá 409', async () => {
      await change('verify').expect(200);
      const seller = await registerAndLogin(app, 'vendedor@x.com');
      const buyer = await registerAndLogin(app, 'comprador@x.com');
      const requestAt = async (hours: number) => {
        const listing = await request(server())
          .post('/listings')
          .set(auth(seller))
          .send(listingPayload())
          .expect(201);
        const res = await request(server())
          .post('/appointments')
          .set(auth(buyer))
          .send({
            listingId: (listing.body as { id: string }).id,
            inspectorProfileId: inspector.profileId,
            startsAt: hoursFromNow(hours, clock.now()),
          })
          .expect(201);
        const { id } = res.body as { id: string };
        await approveAsSeller(app, seller, id);
        return id;
      };
      const accept = (id: string) =>
        request(server())
          .post(`/appointments/${id}/accept`)
          .set(auth(inspector));
      const confirmed = await requestAt(72);
      await accept(confirmed).expect(200);
      const open = await requestAt(96);
      const before = await prisma.appointment.findUniqueOrThrow({
        where: { id: confirmed },
      });

      await change('unverify').expect(200);

      expect(await searchIds()).toEqual([]);
      expect(
        await prisma.appointment.findUniqueOrThrow({
          where: { id: confirmed },
        }),
      ).toEqual(before);
      const res = await accept(open).expect(409);
      expect(res.body).toMatchObject({ code: 'INSPECTOR_NOT_VERIFIED' });
      expect(await verifiedNotices()).toHaveLength(1);
    });

    it.each([
      ['verify', 'Este avaliador já está verificado', 1],
      ['unverify', 'Este avaliador não está verificado', 0],
    ] as const)(
      '%s repetido responde 409, sem registro nem e-mail novo',
      async (action, message, notices) => {
        if (action === 'verify') await change('verify').expect(200);
        const recordsBefore = await records();

        const res = await change(action).expect(409);

        expect(res.body).toMatchObject({ code: 'INVALID_STATE', message });
        expect(await records()).toEqual(recordsBefore);
        expect(await verifiedNotices()).toHaveLength(notices);
      },
    );

    it.each(['verify', 'unverify'] as const)(
      'dois %s simultâneos: um 200, um 409 e um registro só',
      async (action) => {
        for (let round = 1; round <= 5; round++) {
          await prisma.inspectorVerification.deleteMany();
          await prisma.emailMessage.deleteMany();
          await prisma.inspectorProfile.update({
            where: { id: inspector.profileId },
            data: { verified: action === 'unverify' },
          });

          const responses = await Promise.all([change(action), change(action)]);

          expect({
            round,
            statuses: responses.map((res) => res.status).sort((a, b) => a - b),
          }).toEqual({ round, statuses: [200, 409] });
          expect(await records()).toHaveLength(1);
          expect(await verifiedNotices()).toHaveLength(
            action === 'verify' ? 1 : 0,
          );
        }
      },
    );
  });

  describe('upcomingAppointments', () => {
    it('conta só as confirmadas futuras do próprio avaliador', async () => {
      const other = await pendingInspector('outro@x.com');
      const seller = await registerAndLogin(app, 'vendedor@x.com');
      const buyer = await registerAndLogin(app, 'comprador@x.com');
      const appointment = async (
        inspectorUserId: string,
        status: 'ACCEPTED' | 'CANCELLED' | 'REQUESTED',
        hours: number,
      ) => {
        const listing = await request(server())
          .post('/listings')
          .set(auth(seller))
          .send(listingPayload())
          .expect(201);
        await prisma.appointment.create({
          data: {
            listingId: (listing.body as { id: string }).id,
            buyerId: buyer.id,
            sellerId: seller.id,
            inspectorUserId,
            status,
            startsAt: new Date(hoursFromNow(hours, clock.now())),
            endsAt: new Date(hoursFromNow(hours + 1, clock.now())),
            expiresAt:
              status === 'REQUESTED'
                ? new Date(hoursFromNow(1, clock.now()))
                : null,
            endedBy: status === 'CANCELLED' ? 'BUYER' : null,
            priceCents: 15000,
            platformFeeBps: 1000,
            platformFeeCents: 1500,
            inspectorPayoutCents: 13500,
          },
        });
      };
      await appointment(inspector.id, 'ACCEPTED', 24);
      await appointment(inspector.id, 'ACCEPTED', 48);
      await appointment(inspector.id, 'ACCEPTED', -24);
      await appointment(inspector.id, 'CANCELLED', 72);
      await appointment(inspector.id, 'REQUESTED', 96);
      await appointment(other.id, 'ACCEPTED', 120);

      const { items } = await page('status=PENDING');

      expect(
        Object.fromEntries(
          items.map((item) => [item.id, item.upcomingAppointments]),
        ),
      ).toEqual({ [inspector.profileId]: 2, [other.profileId]: 1 });
    });
  });
});
