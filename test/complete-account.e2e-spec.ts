import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { CLOCK } from '../src/common/clock/clock.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SMS_SENDER } from '../src/sms/sms-sender.js';
import { FakeClock } from './support/fake-clock.js';
import { FakeSmsSender } from './support/fake-sms-sender.js';
import {
  completeAccount,
  ERROR_KEYS,
  hoursFromNow,
  inspectorProfilePayload,
  listingPayload,
  registerAndLogin,
  verifiedInspector,
} from './support/fixtures.js';
import type { TestInspector, TestUser } from './support/fixtures.js';
import { jpeg } from './support/images.js';
import {
  closeTestApp,
  createTestApp,
  resetDatabase,
} from './support/test-app.js';

const START = '2030-01-01T12:00:00.000Z';

/** A conta completa: CPF, data de nascimento e celular confirmado. */
describe('Conta completa (e2e)', () => {
  const clock = new FakeClock();
  const sms = new FakeSmsSender();
  let app: INestApplication<App>;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp({
      configure: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(SMS_SENDER)
          .useValue(sms),
    });
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    clock.set(START);
    sms.reset();
    await resetDatabase(app);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  const server = () => request(app.getHttpServer());
  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });

  type State = 'sem nada' | 'só com o CPF' | 'só com o celular' | 'completa';

  /** Conta com o e-mail confirmado no estado pedido. */
  async function account(
    state: State,
    email = 'maria@x.com',
  ): Promise<TestUser> {
    const user = await registerAndLogin(app, email, 'Maria', {
      accountComplete: false,
    });
    if (state === 'sem nada') return user;
    await completeAccount(app, user.id);
    const where = { userId: user.id };
    if (state === 'só com o CPF') await prisma.accountPhone.delete({ where });
    if (state === 'só com o celular') {
      await prisma.personalData.delete({ where });
    }
    return user;
  }

  const accountComplete = async (user: TestUser) =>
    (await server().get('/auth/me').set(auth(user)).expect(200)).body
      .accountComplete as unknown;

  describe('accountComplete no GET /auth/me', () => {
    it.each<[State, boolean]>([
      ['sem nada', false],
      ['só com o CPF', false],
      ['só com o celular', false],
      ['completa', true],
    ])('conta %s: %s', async (state, expected) => {
      const user = await account(state);

      expect(await accountComplete(user)).toBe(expected);
    });

    it('não considera o e-mail', async () => {
      const user = await registerAndLogin(app, 'nova@x.com', 'Nina', {
        emailVerified: false,
      });
      await completeAccount(app, user.id);

      expect(await accountComplete(user)).toBe(true);
    });
  });

  const publish = (user: TestUser, body: object = listingPayload()) =>
    server().post('/listings').set(auth(user)).send(body);
  const becomeInspector = (
    user: TestUser,
    body: object = inspectorProfilePayload,
  ) => server().post('/inspectors/me').set(auth(user)).send(body);
  const ask = (user: TestUser, body: object) =>
    server().post('/appointments').set(auth(user)).send(body);
  const act = (user: TestUser, id: string, action: string) =>
    server().post(`/appointments/${id}/${action}`).set(auth(user));

  async function createListing(owner: TestUser): Promise<string> {
    const res = await publish(owner).expect(201);
    return (res.body as { id: string }).id;
  }

  const requestBody = (listingId: string, inspector: TestInspector) => ({
    listingId,
    inspectorProfileId: inspector.profileId,
    startsAt: hoursFromNow(72, clock.now()),
  });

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

  function expectIncomplete(res: request.Response): void {
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({
      statusCode: 403,
      code: 'ACCOUNT_INCOMPLETE',
      message: 'Complete os seus dados para continuar.',
    });
    expect(Object.keys(res.body as object).sort()).toEqual(ERROR_KEYS);
  }

  describe('conta incompleta', () => {
    let seller: TestUser;
    let inspector: TestInspector;
    let listingId: string;

    beforeEach(async () => {
      seller = await registerAndLogin(app, 'vendedor@x.com', 'Vera');
      inspector = await verifiedInspector(app, 'avaliador@x.com');
      listingId = await createListing(seller);
    });

    describe.each<State>(['sem nada', 'só com o CPF', 'só com o celular'])(
      'conta %s',
      (state) => {
        it.each(['válido', 'inválido'])(
          'publicar, pedir avaliação e virar avaliador dão 403 com corpo %s, sem gravar nada',
          async (kind) => {
            const user = await account(state);
            const valid = kind === 'válido';
            const before = await written();

            const responses = [
              await publish(user, valid ? listingPayload() : { extra: 1 }),
              await ask(
                user,
                valid ? requestBody(listingId, inspector) : { extra: 1 },
              ),
              await becomeInspector(
                user,
                valid ? inspectorProfilePayload : { extra: 1 },
              ),
            ];

            for (const res of responses) expectIncomplete(res);
            expect(await written()).toEqual(before);
          },
        );
      },
    );

    it('completando os dados, o mesmo login faz as três ações', async () => {
      const user = await account('sem nada');
      const actions = async () => [
        await publish(user),
        await ask(user, requestBody(listingId, inspector)),
        await becomeInspector(user),
      ];

      for (const res of await actions()) expectIncomplete(res);
      expect(await accountComplete(user)).toBe(false);

      await server()
        .post('/auth/personal-data')
        .set(auth(user))
        .send({ cpf: '52998224725', birthDate: '1990-05-20' })
        .expect(201);
      for (const res of await actions()) expectIncomplete(res);
      expect(await accountComplete(user)).toBe(false);

      await server()
        .post('/auth/phone/request')
        .set(auth(user))
        .send({ phone: '15999991234' })
        .expect(204);
      const code = /\d{6}/.exec(sms.sent.at(-1)?.text ?? '')?.[0];
      await server()
        .post('/auth/phone/confirm')
        .set(auth(user))
        .send({ code })
        .expect(200);
      expect(await accountComplete(user)).toBe(true);
      expect((await actions()).map((res) => res.status)).toEqual([
        201, 201, 201,
      ]);
    });
  });

  it('o que já existe continua funcionando sem os dados da conta', async () => {
    const seller = await registerAndLogin(app, 'vendedor@x.com', 'Vera');
    const buyer = await registerAndLogin(app, 'comprador@x.com', 'Bruno');
    const inspector = await verifiedInspector(app, 'avaliador@x.com');
    const toPause = await createListing(seller);
    const toRequest = await createListing(seller);
    const created = await ask(buyer, requestBody(toRequest, inspector)).expect(
      201,
    );
    const { id } = created.body as { id: string };
    await prisma.personalData.deleteMany();
    await prisma.accountPhone.deleteMany();

    const listing = `/listings/${toPause}`;
    const responses = [
      await server()
        .patch(listing)
        .set(auth(seller))
        .send({ title: 'Gol revisado' }),
      await server().post(`${listing}/pause`).set(auth(seller)),
      await server().post(`${listing}/activate`).set(auth(seller)),
      await server()
        .patch('/inspectors/me')
        .set(auth(inspector))
        .send({ bio: 'Mecânico há 16 anos.' }),
      await act(seller, id, 'seller-accept'),
      await act(inspector, id, 'accept'),
      await act(buyer, id, 'cancel'),
    ];

    expect(responses.map((res) => res.status)).toEqual(Array(7).fill(200));
  });

  it('foto, recusas, laudo, venda e arquivamento também seguem sem os dados', async () => {
    const seller = await registerAndLogin(app, 'vendedor@x.com', 'Vera');
    const buyer = await registerAndLogin(app, 'comprador@x.com', 'Bruno');
    const inspector = await verifiedInspector(app, 'avaliador@x.com');
    const toSell = await createListing(seller);
    const startsAt = hoursFromNow(72, clock.now());

    async function requested(): Promise<string> {
      const listingId = await createListing(seller);
      const res = await ask(buyer, {
        ...requestBody(listingId, inspector),
        startsAt,
      }).expect(201);
      return (res.body as { id: string }).id;
    }

    const toReport = await requested();
    const toSellerDecline = await requested();
    const toInspectorDecline = await requested();
    await prisma.personalData.deleteMany();
    await prisma.accountPhone.deleteMany();

    const photo = await server()
      .post(`/listings/${toSell}/photos`)
      .set(auth(seller))
      .attach('file', await jpeg(100, 80), 'foto.jpg');
    const responses = [
      photo,
      await act(seller, toSellerDecline, 'seller-decline'),
      await act(seller, toInspectorDecline, 'seller-accept'),
      await act(inspector, toInspectorDecline, 'decline'),
      await act(seller, toReport, 'seller-accept'),
      await act(inspector, toReport, 'accept'),
    ];
    clock.set(new Date(Date.parse(startsAt) + 60_000));
    responses.push(
      await act(inspector, toReport, 'report').send({
        items: [
          'ENGINE',
          'BODYWORK_PAINT',
          'SUSPENSION_BRAKES',
          'DOCUMENTS',
        ].map((item) => ({ item, result: 'OK' })),
        conclusion: 'Carro em bom estado geral, vale a compra.',
      }),
      await server().post(`/listings/${toSell}/mark-sold`).set(auth(seller)),
      await server().delete(`/listings/${toSell}`).set(auth(seller)),
    );

    expect(responses.map((res) => res.status)).toEqual([
      201, 200, 200, 200, 200, 200, 200, 200, 204,
    ]);
  });
});
