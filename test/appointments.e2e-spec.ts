import { inspect } from 'node:util';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { APPOINTMENT_OPEN_TRIPLET_INDEX } from '../src/appointments/appointments.constants.js';
import { ErrorCode } from '../src/common/errors/error-code.js';
import {
  isPgError,
  isUniqueViolationOn,
} from '../src/common/prisma/prisma-errors.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  approveAsSeller,
  ERROR_KEYS,
  hoursFromNow,
  inspectorProfilePayload,
  listingPayload,
  registerAndLogin,
  VALIDATION_ERROR_KEYS,
  verifiedInspector,
} from './support/fixtures.js';
import type { TestInspector, TestUser } from './support/fixtures.js';
import {
  closeTestApp,
  createTestApp,
  resetDatabase,
} from './support/test-app.js';

describe('Appointments (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let seller: TestUser;
  let buyer: TestUser;
  let inspector: TestInspector;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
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

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });

  async function createListing(): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/listings')
      .set(auth(seller))
      .send(listingPayload())
      .expect(201);
    return (res.body as { id: string }).id;
  }

  function requestAppointment(listingId: string, startsAt = hoursFromNow(72)) {
    return request(app.getHttpServer())
      .post('/appointments')
      .set(auth(buyer))
      .send({ listingId, inspectorProfileId: inspector.profileId, startsAt });
  }

  describe('PAID com expiresAt vencido (ex.: herdado ao avançar o estado pelo prisma studio)', () => {
    async function paidWithStaleDeadline(): Promise<string> {
      const listingId = await createListing();
      const created = await requestAppointment(listingId).expect(201);
      await prisma.appointment.update({
        where: { id: created.body.id },
        data: {
          status: 'PAID',
          meetingAddress: 'Rua A, 10',
          expiresAt: new Date(Date.now() - 3_600_000),
        },
      });
      return created.body.id as string;
    }

    it('continua ocupando o horário: outro pedido no mesmo horário recebe 409', async () => {
      await paidWithStaleDeadline();
      const otherBuyer = await registerAndLogin(
        app,
        'outro.comprador@x.com',
        'Olga',
      );
      const otherListing = await createListing();

      const res = await request(app.getHttpServer())
        .post('/appointments')
        .set(auth(otherBuyer))
        .send({
          listingId: otherListing,
          inspectorProfileId: inspector.profileId,
          startsAt: hoursFromNow(72),
        })
        .expect(409);

      expect(res.body.message).toBe(
        'O avaliador não está disponível nesse horário',
      );
    });

    it('não é expirado pela limpeza do aceite de outro agendamento do mesmo avaliador', async () => {
      const paidId = await paidWithStaleDeadline();
      const otherBuyer = await registerAndLogin(
        app,
        'outro.comprador@x.com',
        'Olga',
      );
      const otherListing = await createListing();
      // Horário que não se sobrepõe: o aceite passa e roda a limpeza dos vencidos.
      const other = await request(app.getHttpServer())
        .post('/appointments')
        .set(auth(otherBuyer))
        .send({
          listingId: otherListing,
          inspectorProfileId: inspector.profileId,
          startsAt: hoursFromNow(96),
        })
        .expect(201);
      await approveAsSeller(app, seller, other.body.id);

      await request(app.getHttpServer())
        .post(`/appointments/${other.body.id}/accept`)
        .set(auth(inspector))
        .expect(200);

      const paid = await prisma.appointment.findUniqueOrThrow({
        where: { id: paidId },
      });
      expect(paid.status).toBe('PAID');
      expect(paid.endedBy).toBeNull();
    });
  });

  describe('anúncio saindo de ACTIVE', () => {
    it.each(['pause', 'mark-sold'])(
      '%s cancela os agendamentos em aberto do anúncio (CANCELLED, endedBy SELLER)',
      async (route) => {
        const listingId = await createListing();
        const created = await requestAppointment(listingId).expect(201);
        expect(created.body.status).toBe('AWAITING_SELLER');

        await request(app.getHttpServer())
          .post(`/listings/${listingId}/${route}`)
          .set(auth(seller))
          .expect(200);

        const saved = await prisma.appointment.findUniqueOrThrow({
          where: { id: created.body.id },
        });
        expect(saved).toMatchObject({ status: 'CANCELLED', endedBy: 'SELLER' });
        expect(saved.endedAt).toBeInstanceOf(Date);
      },
    );

    it('DELETE (arquivar) também cancela os agendamentos em aberto (endedBy SELLER)', async () => {
      const listingId = await createListing();
      const created = await requestAppointment(listingId).expect(201);
      expect(created.body.status).toBe('AWAITING_SELLER');

      await request(app.getHttpServer())
        .delete(`/listings/${listingId}`)
        .set(auth(seller))
        .expect(204);

      const saved = await prisma.appointment.findUniqueOrThrow({
        where: { id: created.body.id },
      });
      expect(saved).toMatchObject({ status: 'CANCELLED', endedBy: 'SELLER' });
    });

    it('pause cancela também um REQUESTED aprovado pelo vendedor (CANCELLED, endedBy SELLER)', async () => {
      const listingId = await createListing();
      const id = await requestedAppointment(listingId);
      expect(
        (await prisma.appointment.findUniqueOrThrow({ where: { id } })).status,
      ).toBe('REQUESTED');

      await request(app.getHttpServer())
        .post(`/listings/${listingId}/pause`)
        .set(auth(seller))
        .expect(200);

      const saved = await prisma.appointment.findUniqueOrThrow({
        where: { id },
      });
      expect(saved).toMatchObject({ status: 'CANCELLED', endedBy: 'SELLER' });
    });

    it('pause cancela também um agendamento ACCEPTED (CANCELLED, endedBy SELLER)', async () => {
      const listingId = await createListing();
      const id = await requestedAppointment(listingId);
      await act(inspector, id, 'accept').expect(200);

      await request(app.getHttpServer())
        .post(`/listings/${listingId}/pause`)
        .set(auth(seller))
        .expect(200);

      const saved = await prisma.appointment.findUniqueOrThrow({
        where: { id },
      });
      expect(saved).toMatchObject({ status: 'CANCELLED', endedBy: 'SELLER' });
    });

    it('responde 409 e não muda nada quando há agendamento PAID', async () => {
      const listingId = await createListing();
      const created = await requestAppointment(listingId).expect(201);
      // PAID não tem rota nesta branch: o estado é posto direto no banco.
      await prisma.appointment.update({
        where: { id: created.body.id },
        data: { status: 'PAID', meetingAddress: 'Rua A, 10', expiresAt: null },
      });

      const res = await request(app.getHttpServer())
        .post(`/listings/${listingId}/pause`)
        .set(auth(seller))
        .expect(409);

      expect(res.body.message).toBe(
        'O anúncio tem avaliação paga em andamento; não é possível pausar, vender ou arquivar',
      );
      expect(
        (await prisma.listing.findUniqueOrThrow({ where: { id: listingId } }))
          .status,
      ).toBe('ACTIVE');
      expect(
        (
          await prisma.appointment.findUniqueOrThrow({
            where: { id: created.body.id },
          })
        ).status,
      ).toBe('PAID');
    });

    it('criação e pausa simultâneas: nunca 500 e nunca sobra agendamento aberto em anúncio pausado', async () => {
      const rounds = 8;
      for (let round = 0; round < rounds; round++) {
        await prisma.appointment.deleteMany();
        const listingId = await createListing();

        const [created, paused] = await Promise.all([
          requestAppointment(listingId),
          request(app.getHttpServer())
            .post(`/listings/${listingId}/pause`)
            .set(auth(seller)),
        ]);

        expect([201, 404]).toContain(created.status);
        if (created.status === 201)
          expect(created.body.status, `rodada ${round}`).toBe(
            'AWAITING_SELLER',
          );
        expect(paused.status).toBe(200);
        const open = await prisma.appointment.count({
          where: {
            listingId,
            status: {
              in: [
                'AWAITING_SELLER',
                'REQUESTED',
                'ACCEPTED',
                'AWAITING_PAYMENT',
              ],
            },
          },
        });
        expect(
          open,
          `rodada ${round}: agendamento aberto em anúncio pausado`,
        ).toBe(0);
        if (created.status === 201) {
          const saved = await prisma.appointment.findUniqueOrThrow({
            where: { id: created.body.id },
          });
          expect(saved).toMatchObject({
            status: 'CANCELLED',
            endedBy: 'SELLER',
          });
        }
      }
    });
  });

  describe('CHECK Appointment_expires_chk (banco)', () => {
    it('recusa gravar um ACCEPTED com expiresAt preenchido, por SQL direto', async () => {
      const id = await requestedAppointment();

      const error: unknown = await prisma.$executeRaw`
        UPDATE "Appointment"
        SET "status" = 'ACCEPTED', "expiresAt" = "startsAt"
        WHERE "id" = ${id}`.then(
        () => null,
        (reason: unknown) => reason,
      );

      expect(isPgError(error, '23514')).toBe(true);
      expect(inspect(error, { depth: 10 })).toContain(
        'Appointment_expires_chk',
      );
    });

    it.each([
      ['REQUESTED (aprovado pelo vendedor)', 'REQUESTED'],
      ['AWAITING_SELLER', 'AWAITING_SELLER'],
    ] as const)(
      'recusa gravar um %s sem expiresAt, por SQL direto',
      async (_label, status) => {
        const id =
          status === 'REQUESTED'
            ? await requestedAppointment()
            : await awaitingSellerAppointment();
        expect(
          (await prisma.appointment.findUniqueOrThrow({ where: { id } }))
            .status,
        ).toBe(status);

        const error: unknown = await prisma.$executeRaw`
          UPDATE "Appointment" SET "expiresAt" = NULL WHERE "id" = ${id}`.then(
          () => null,
          (reason: unknown) => reason,
        );

        expect(isPgError(error, '23514')).toBe(true);
        expect(inspect(error, { depth: 10 })).toContain(
          'Appointment_expires_chk',
        );
      },
    );
  });

  describe('banco: estado padrão e índice do trio em aberto', () => {
    it('o status padrão da coluna é AWAITING_SELLER', async () => {
      const [column] = await prisma.$queryRaw<{ column_default: string }[]>`
        SELECT column_default FROM information_schema.columns
        WHERE table_name = 'Appointment' AND column_name = 'status'`;

      expect(column.column_default).toBe(
        `'AWAITING_SELLER'::"AppointmentStatus"`,
      );
    });

    it(`${APPOINTMENT_OPEN_TRIPLET_INDEX} barra um segundo AWAITING_SELLER do mesmo comprador, anúncio e avaliador, gravado direto no banco`, async () => {
      const id = await awaitingSellerAppointment();
      const original = await prisma.appointment.findUniqueOrThrow({
        where: { id },
      });
      expect(original.status).toBe('AWAITING_SELLER');

      const error: unknown = await prisma.appointment
        .create({
          data: {
            listingId: original.listingId,
            buyerId: original.buyerId,
            sellerId: original.sellerId,
            inspectorUserId: original.inspectorUserId,
            status: 'AWAITING_SELLER',
            startsAt: new Date(original.startsAt.getTime() + 86_400_000),
            endsAt: new Date(original.endsAt.getTime() + 86_400_000),
            expiresAt: original.expiresAt,
            priceCents: original.priceCents,
            platformFeeBps: original.platformFeeBps,
            platformFeeCents: original.platformFeeCents,
            inspectorPayoutCents: original.inspectorPayoutCents,
          },
        })
        .then(
          () => null,
          (reason: unknown) => reason,
        );

      expect(isUniqueViolationOn(error, APPOINTMENT_OPEN_TRIPLET_INDEX)).toBe(
        true,
      );
    });
  });

  describe('CHECK Appointment_meeting_area_chk (banco)', () => {
    const AREA = { neighborhood: 'Centro', city: 'Barretos', state: 'SP' };

    /** UPDATE direto das colunas; devolve o erro, ou null se gravou. */
    async function writeArea(
      columns: Record<string, string | null>,
    ): Promise<unknown> {
      const id = await requestedAppointment();
      return prisma.$executeRaw`
        UPDATE "Appointment"
        SET "meetingNeighborhood" = ${columns.neighborhood},
            "meetingCity" = ${columns.city},
            "meetingState" = ${columns.state}
        WHERE "id" = ${id}`.then(
        () => null,
        (reason: unknown) => reason,
      );
    }

    it.each(['neighborhood', 'city', 'state'])(
      'recusa o local sem %s',
      async (field) => {
        const error = await writeArea({ ...AREA, [field]: null });

        expect(isPgError(error, '23514')).toBe(true);
        expect(inspect(error, { depth: 10 })).toContain(
          'Appointment_meeting_area_chk',
        );
      },
    );

    it.each([
      ['inteiro', AREA],
      ['todo nulo', { neighborhood: null, city: null, state: null }],
    ])('aceita o local %s', async (_name, columns) => {
      expect(await writeArea(columns)).toBeNull();
    });
  });

  // Helpers dos blocos abaixo.

  const ADDRESS = 'Rua das Flores, 123, Boituva/SP';
  const BASE_KEYS = [
    'availableActions',
    'buyer',
    'createdAt',
    'endedBy',
    'endsAt',
    'expiresAt',
    'id',
    'inspector',
    'listing',
    'meetingAddress',
    'meetingArea',
    'myRole',
    'seller',
    'startsAt',
    'status',
  ];
  const KEYS_BY_ROLE = {
    SELLER: [...BASE_KEYS].sort(),
    BUYER: [...BASE_KEYS, 'priceCents'].sort(),
    INSPECTOR: [
      ...BASE_KEYS,
      'inspectorPayoutCents',
      'platformFeeBps',
      'platformFeeCents',
      'priceCents',
    ].sort(),
  };
  /**
   * Codes possíveis de quem perde a corrida accept × cancel (um único
   * agendamento, nenhum outro ocupa o horário: SLOT_UNAVAILABLE não acontece).
   */
  const RACE_CODES: ErrorCode[] = [
    ErrorCode.STATE_CHANGED,
    ErrorCode.INVALID_STATE,
  ];
  const NOT_FOUND = 'Agendamento não encontrado';
  /** Code do erro (o front decide pelo code, nunca pela mensagem). */
  function errorCode(res: request.Response | undefined): unknown {
    return (res?.body as { code?: unknown } | undefined)?.code;
  }
  type Role = keyof typeof KEYS_BY_ROLE;
  type Action =
    'accept' | 'decline' | 'cancel' | 'seller-accept' | 'seller-decline';

  function userFor(role: Role): TestUser {
    return { BUYER: buyer, SELLER: seller, INSPECTOR: inspector }[role];
  }

  async function createListingAs(owner: TestUser): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/listings')
      .set(auth(owner))
      .send(listingPayload())
      .expect(201);
    return (res.body as { id: string }).id;
  }

  function requestAs(
    user: TestUser,
    listingId: string,
    startsAt = hoursFromNow(72),
    inspectorProfileId = inspector.profileId,
  ) {
    return request(app.getHttpServer())
      .post('/appointments')
      .set(auth(user))
      .send({ listingId, inspectorProfileId, startsAt });
  }

  function act(user: TestUser, id: string, action: Action) {
    return request(app.getHttpServer())
      .post(`/appointments/${id}/${action}`)
      .set(auth(user))
      .send({});
  }

  function getOne(user: TestUser, id: string) {
    return request(app.getHttpServer())
      .get(`/appointments/${id}`)
      .set(auth(user));
  }

  /** Pedido recém-criado: aguardando o vendedor (AWAITING_SELLER). */
  async function awaitingSellerAppointment(
    listingId?: string,
  ): Promise<string> {
    const res = await requestAppointment(
      listingId ?? (await createListing()),
    ).expect(201);
    return (res.body as { id: string }).id;
  }

  /** Pedido aprovado pelo vendedor: aguardando o avaliador (REQUESTED). */
  async function requestedAppointment(listingId?: string): Promise<string> {
    const id = await awaitingSellerAppointment(listingId);
    await approveAsSeller(app, seller, id);
    return id;
  }

  async function acceptedAppointment(): Promise<string> {
    const id = await requestedAppointment();
    await act(inspector, id, 'accept').expect(200);
    return id;
  }

  function expectNoUserIds(body: unknown): void {
    const json = JSON.stringify(body);
    expect(json).not.toContain('"buyerId"');
    expect(json).not.toContain('"sellerId"');
    expect(json).not.toContain('"inspectorUserId"');
    expect(json).not.toContain(buyer.id);
    expect(json).not.toContain(seller.id);
    expect(json).not.toContain(inspector.id);
  }

  describe('fluxo feliz até ACCEPTED', () => {
    it('o comprador cria o pedido: 201 no formato do comprador, AWAITING_SELLER e priceCents 15000', async () => {
      const listingId = await createListing();

      const res = await requestAppointment(listingId).expect(201);

      expect(res.body).toMatchObject({
        myRole: 'BUYER',
        status: 'AWAITING_SELLER',
        priceCents: 15000,
        listing: {
          id: listingId,
          title: 'Gol 1.0 2018 completo',
          city: 'Boituva',
          state: 'SP',
        },
        inspector: { profileId: inspector.profileId, name: 'Ivo Avaliador' },
        buyer: { name: 'Bruno Comprador' },
        seller: { name: 'Vera Vendedora' },
        meetingAddress: null,
        endedBy: null,
        availableActions: ['CANCEL'],
      });
      expect(Object.keys(res.body).sort()).toEqual(KEYS_BY_ROLE.BUYER);
    });

    it('o avaliador aceita: 200 no formato do avaliador, com comissão 1500 e repasse 13500', async () => {
      const id = await requestedAppointment();

      const res = await act(inspector, id, 'accept').expect(200);

      expect(res.body).toMatchObject({
        myRole: 'INSPECTOR',
        status: 'ACCEPTED',
        priceCents: 15000,
        platformFeeBps: 1000,
        platformFeeCents: 1500,
        inspectorPayoutCents: 13500,
      });
      expect(Object.keys(res.body).sort()).toEqual(KEYS_BY_ROLE.INSPECTOR);
    });

    it('o aceite confirma o agendamento sem prazo: expiresAt null na resposta e no banco', async () => {
      const id = await requestedAppointment();

      const res = await act(inspector, id, 'accept').expect(200);

      expect(res.body.expiresAt).toBeNull();
      const saved = await prisma.appointment.findUniqueOrThrow({
        where: { id },
      });
      expect(saved).toMatchObject({ status: 'ACCEPTED', expiresAt: null });
    });

    it('POST /appointments/:id/confirm não existe: 404 ROUTE_NOT_FOUND e o agendamento segue ACCEPTED', async () => {
      const id = await acceptedAppointment();

      const res = await request(app.getHttpServer())
        .post(`/appointments/${id}/confirm`)
        .set(auth(seller))
        .send({ meetingAddress: ADDRESS });

      expect(res.status).toBe(404);
      expect(errorCode(res)).toBe(ErrorCode.ROUTE_NOT_FOUND);
      expect(
        (await prisma.appointment.findUniqueOrThrow({ where: { id } })).status,
      ).toBe('ACCEPTED');
    });

    it.each(['BUYER', 'SELLER', 'INSPECTOR'] as const)(
      'GET /appointments/:id para %s devolve exatamente as chaves do seu papel',
      async (role) => {
        const id = await acceptedAppointment();

        const res = await getOne(userFor(role), id).expect(200);

        expect(res.body).toMatchObject({
          id,
          myRole: role,
          status: 'ACCEPTED',
        });
        expect(Object.keys(res.body).sort()).toEqual(KEYS_BY_ROLE[role]);
      },
    );

    it('nenhuma resposta do fluxo traz id de usuário (nem buyerId/sellerId/inspectorUserId, nem os valores)', async () => {
      const listingId = await createListing();
      const created = await requestAppointment(listingId).expect(201);
      const id = (created.body as { id: string }).id;
      expect(created.body.status).toBe('AWAITING_SELLER');
      const approved = await approveAsSeller(app, seller, id);
      const accepted = await act(inspector, id, 'accept').expect(200);
      const bodies: unknown[] = [created.body, approved.body, accepted.body];
      for (const user of [buyer, seller, inspector]) {
        bodies.push((await getOne(user, id).expect(200)).body);
        bodies.push(
          (
            await request(app.getHttpServer())
              .get('/appointments')
              .set(auth(user))
              .expect(200)
          ).body,
        );
      }

      for (const body of bodies) expectNoUserIds(body);
    });

    describe('OpenAPI (/docs-json)', () => {
      const ref = (name: string) => `#/components/schemas/${name}`;

      it('o 200 de GET /appointments/{id} é oneOf dos 3 perfis com discriminador myRole', async () => {
        const res = await request(app.getHttpServer())
          .get('/docs-json')
          .expect(200);

        // A rota referencia o schema nomeado da união, que tem o oneOf e o discriminador.
        const routeSchema =
          res.body.paths['/appointments/{id}'].get.responses['200'].content[
            'application/json'
          ].schema;
        expect(routeSchema).toEqual({ $ref: ref('AppointmentResponseDto') });
        const schema = res.body.components.schemas.AppointmentResponseDto;
        expect(schema.oneOf).toEqual([
          { $ref: ref('BuyerAppointmentResponseDto') },
          { $ref: ref('SellerAppointmentResponseDto') },
          { $ref: ref('InspectorAppointmentResponseDto') },
        ]);
        expect(schema.discriminator).toEqual({
          propertyName: 'myRole',
          mapping: {
            BUYER: ref('BuyerAppointmentResponseDto'),
            SELLER: ref('SellerAppointmentResponseDto'),
            INSPECTOR: ref('InspectorAppointmentResponseDto'),
          },
        });
      });

      it.each([
        ['SellerAppointmentResponseDto', 'SELLER'],
        ['BuyerAppointmentResponseDto', 'BUYER'],
        ['InspectorAppointmentResponseDto', 'INSPECTOR'],
      ] as const)(
        'o schema %s tem exatamente as propriedades do papel %s',
        async (name, role) => {
          const res = await request(app.getHttpServer())
            .get('/docs-json')
            .expect(200);

          const schema = res.body.components.schemas[name];
          expect(Object.keys(schema.properties).sort()).toEqual(
            KEYS_BY_ROLE[role],
          );
          expect(schema.properties.myRole.enum).toEqual([role]);
        },
      );
    });

    describe('GET /appointments (filtros)', () => {
      /** Comprador num agendamento (anúncio da Vera) e vendedor em outro (anúncio dele, pedido pela Vera). */
      async function buyerInBothRoles(): Promise<{
        asBuyer: string;
        asSeller: string;
      }> {
        const asBuyer = await requestedAppointment();
        const buyersListing = await createListingAs(buyer);
        const res = await requestAs(
          seller,
          buyersListing,
          hoursFromNow(96),
        ).expect(201);
        return { asBuyer, asSeller: (res.body as { id: string }).id };
      }

      it('sem filtro traz os agendamentos em que o usuário participa, cada um no formato do seu papel', async () => {
        const { asBuyer, asSeller } = await buyerInBothRoles();

        const res = await request(app.getHttpServer())
          .get('/appointments')
          .set(auth(buyer))
          .expect(200);

        expect(res.body).toMatchObject({ total: 2, page: 1, limit: 20 });
        const roles = Object.fromEntries(
          (res.body.items as { id: string; myRole: string }[]).map((i) => [
            i.id,
            i.myRole,
          ]),
        );
        expect(roles).toEqual({ [asBuyer]: 'BUYER', [asSeller]: 'SELLER' });
      });

      it.each([
        ['BUYER', 'asBuyer'],
        ['SELLER', 'asSeller'],
      ] as const)(
        '?as=%s traz só os agendamentos em que o usuário tem esse papel',
        async (as, key) => {
          const ids = await buyerInBothRoles();

          const res = await request(app.getHttpServer())
            .get('/appointments')
            .query({ as })
            .set(auth(buyer))
            .expect(200);

          expect(res.body.total).toBe(1);
          expect(res.body.items).toHaveLength(1);
          expect(res.body.items[0]).toMatchObject({ id: ids[key], myRole: as });
        },
      );

      it('?status=ACCEPTED traz só os aceitos', async () => {
        const { asBuyer } = await buyerInBothRoles();
        await act(inspector, asBuyer, 'accept').expect(200);

        const res = await request(app.getHttpServer())
          .get('/appointments')
          .query({ status: 'ACCEPTED' })
          .set(auth(buyer))
          .expect(200);

        expect(res.body.total).toBe(1);
        expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([
          asBuyer,
        ]);
      });

      it('responde 400 no formato de validação com limit=51', async () => {
        const res = await request(app.getHttpServer())
          .get('/appointments')
          .query({ limit: 51 })
          .set(auth(buyer))
          .expect(400);

        expect(res.body.message).toBe('Dados inválidos');
        expect(Object.keys(res.body).sort()).toEqual(VALIDATION_ERROR_KEYS);
        expect(res.body.errors).toEqual(['limit must not be greater than 50']);
      });

      it.each(['1e20', '10001'])(
        'responde 400 (não 500) com page=%s, acima do teto de 10000',
        async (page) => {
          const res = await request(app.getHttpServer())
            .get('/appointments')
            .query({ page })
            .set(auth(buyer))
            .expect(400);

          expect(res.body.message).toBe('Dados inválidos');
          expect(res.body.errors).toEqual([
            'page must not be greater than 10000',
          ]);
        },
      );

      it('aceita page=10000 (o teto) e devolve página vazia', async () => {
        const res = await request(app.getHttpServer())
          .get('/appointments')
          .query({ page: 10000 })
          .set(auth(buyer))
          .expect(200);

        expect(res.body).toMatchObject({ items: [], page: 10000 });
      });
    });

    describe('GET /appointments (período e ordem)', () => {
      /** 00:00 de 11/03 e de 12/03 em Brasília. */
      const DAY_START = '2030-03-11T00:00:00-03:00';
      const DAY_END = '2030-03-12T00:00:00-03:00';
      const FORMAT_RULE =
        'precisa estar no formato aaaa-mm-ddThh:mm:ss (.sss opcional) com fuso Z ou ±hh:mm, com ano de 1900 a 2099';
      const ORDER_MESSAGE = 'startsFrom precisa ser anterior a startsBefore';

      /**
       * Quatro ACCEPTED do avaliador, gravados direto no banco para fixar
       * startsAt e createdAt: a é do dia 10, b começa às 00:00 do dia 11, c é
       * do dia 11 e d começa às 00:00 do dia 12. Pelo createdAt (padrão), a
       * ordem é b, a, d, c.
       */
      let a: string;
      let b: string;
      let c: string;
      let d: string;

      async function seed(data: {
        startsAt: string;
        createdAt?: string;
        id?: string;
        status?: 'ACCEPTED' | 'CANCELLED';
        buyerId?: string;
        inspectorUserId?: string;
      }): Promise<string> {
        const startsAt = new Date(data.startsAt);
        const status = data.status ?? 'ACCEPTED';
        const row = await prisma.appointment.create({
          data: {
            id: data.id,
            listingId: await createListing(),
            buyerId: data.buyerId ?? buyer.id,
            sellerId: seller.id,
            inspectorUserId: data.inspectorUserId ?? inspector.id,
            status,
            endedBy: status === 'CANCELLED' ? 'BUYER' : null,
            startsAt,
            endsAt: new Date(startsAt.getTime() + 3_600_000),
            createdAt: new Date(data.createdAt ?? '2029-01-01T00:00:00Z'),
            priceCents: 15000,
            platformFeeBps: 1000,
            platformFeeCents: 1500,
            inspectorPayoutCents: 13500,
          },
        });
        return row.id;
      }

      beforeEach(async () => {
        a = await seed({
          startsAt: '2030-03-10T12:00:00Z',
          createdAt: '2029-01-03T00:00:00Z',
        });
        b = await seed({
          startsAt: '2030-03-11T03:00:00Z',
          createdAt: '2029-01-04T00:00:00Z',
        });
        c = await seed({
          startsAt: '2030-03-11T12:00:00Z',
          createdAt: '2029-01-01T00:00:00Z',
        });
        d = await seed({
          startsAt: '2030-03-12T03:00:00Z',
          createdAt: '2029-01-02T00:00:00Z',
        });
      });

      /** Status, ids na ordem da resposta e total, para comparar de uma vez. */
      async function pageOf(
        query: Record<string, string | number>,
        user: TestUser = inspector,
        url = '/appointments',
      ) {
        const res = await request(app.getHttpServer())
          .get(url)
          .query(query)
          .set(auth(user));
        const body = res.body as { items?: { id: string }[]; total?: number };
        return {
          status: res.status,
          ids: body.items?.map((item) => item.id),
          total: body.total,
        };
      }

      const ok = (ids: string[], total = ids.length) => ({
        status: 200,
        ids,
        total,
      });

      async function errorOf(query: Record<string, string>) {
        const res = await request(app.getHttpServer())
          .get('/appointments')
          .query(query)
          .set(auth(inspector));
        const body = res.body as { code?: string; errors?: string[] };
        return { status: res.status, code: body.code, errors: body.errors };
      }

      const invalid = (...errors: string[]) => ({
        status: 400,
        code: 'VALIDATION_FAILED',
        errors,
      });

      it('sem os parâmetros novos, mantém a ordem por createdAt, o total e a paginação', async () => {
        const res = await request(app.getHttpServer())
          .get('/appointments')
          .set(auth(inspector))
          .expect(200);

        expect(res.body).toMatchObject({ total: 4, page: 1, limit: 20 });
        expect((res.body.items as { id: string }[]).map((i) => i.id)).toEqual([
          b,
          a,
          d,
          c,
        ]);
      });

      it('sort=RECENT dá a ordem padrão', async () => {
        expect(await pageOf({ sort: 'RECENT' })).toEqual(ok([b, a, d, c]));
      });

      it('só startsFrom: traz do instante em diante, inclusive', async () => {
        expect(await pageOf({ startsFrom: DAY_START })).toEqual(ok([b, d, c]));
      });

      it('só startsBefore: traz antes do instante, exclusive', async () => {
        expect(await pageOf({ startsBefore: DAY_START })).toEqual(ok([a]));
      });

      it('startsFrom e startsBefore: traz só o período', async () => {
        expect(
          await pageOf({ startsFrom: DAY_START, startsBefore: DAY_END }),
        ).toEqual(ok([b, c]));
      });

      it('a agenda: as=INSPECTOR, status=ACCEPTED, período e STARTS_AT_ASC', async () => {
        await seed({
          startsAt: '2030-03-11T15:00:00Z',
          status: 'CANCELLED',
        });
        const otherInspector = await verifiedInspector(
          app,
          'outro.avaliador@x.com',
          'Otávio Avaliador',
        );
        // O avaliador como comprador: fica fora de as=INSPECTOR.
        await seed({
          startsAt: '2030-03-11T16:00:00Z',
          buyerId: inspector.id,
          inspectorUserId: otherInspector.id,
        });

        expect(
          await pageOf({
            as: 'INSPECTOR',
            status: 'ACCEPTED',
            startsFrom: DAY_START,
            startsBefore: DAY_END,
            sort: 'STARTS_AT_ASC',
          }),
        ).toEqual(ok([b, c]));
      });

      it('STARTS_AT_ASC pagina em sequência: a página 2 continua de onde a 1 parou', async () => {
        const query = { sort: 'STARTS_AT_ASC', limit: 3 };

        expect([
          await pageOf({ ...query, page: 1 }),
          await pageOf({ ...query, page: 2 }),
        ]).toEqual([ok([a, b, c], 4), ok([d], 4)]);
      });

      it('STARTS_AT_ASC desempata o mesmo horário pelo id', async () => {
        const first = '00000000-0000-4000-8000-000000000001';
        const second = '00000000-0000-4000-8000-000000000002';
        const startsAt = '2030-04-01T12:00:00Z';
        await seed({ id: second, startsAt, status: 'CANCELLED' });
        await seed({ id: first, startsAt, status: 'CANCELLED' });
        const query = {
          sort: 'STARTS_AT_ASC',
          startsFrom: '2030-04-01T00:00:00Z',
          limit: 1,
        };

        expect([
          await pageOf({ ...query, page: 1 }),
          await pageOf({ ...query, page: 2 }),
        ]).toEqual([ok([first], 2), ok([second], 2)]);
      });

      it('aceita o fuso +03:00 codificado como %2B03:00', async () => {
        expect(
          await pageOf(
            {},
            inspector,
            '/appointments?startsFrom=2030-03-11T06:00:00%2B03:00',
          ),
        ).toEqual(ok([b, d, c]));
      });

      it('o mesmo instante escrito com -03:00 e com Z dá o mesmo resultado', async () => {
        expect([
          await pageOf({ startsFrom: DAY_START }),
          await pageOf({ startsFrom: '2030-03-11T03:00:00Z' }),
        ]).toEqual([ok([b, d, c]), ok([b, d, c])]);
      });

      it('aceita o último ano do formato (2099-12-31T23:59:59-03:00) nos dois parâmetros', async () => {
        const last = '2099-12-31T23:59:59-03:00';

        expect([
          await pageOf({ startsBefore: last }),
          await pageOf({ startsFrom: last }),
        ]).toEqual([ok([b, a, d, c]), ok([])]);
      });

      it('aceita os fusos extremos, que levam o instante para fora da faixa de anos (+23:59 e -23:59)', async () => {
        expect([
          await pageOf(
            {},
            inspector,
            '/appointments?startsFrom=1900-01-01T00:00:00%2B23:59',
          ),
          await pageOf(
            {},
            inspector,
            '/appointments?startsBefore=2099-12-31T23:59:59-23:59',
          ),
        ]).toEqual([ok([b, a, d, c]), ok([b, a, d, c])]);
      });

      it.each([
        ['startsFrom', 'ano 1899', '1899-12-31T23:59:59Z'],
        ['startsFrom', 'ano 2100', '2100-01-01T00:00:00Z'],
        ['startsBefore', 'ano 1899', '1899-12-31T23:59:59Z'],
        ['startsBefore', 'ano 2100', '2100-01-01T00:00:00Z'],
        ['startsFrom', 'data sem fuso', '2030-03-11T00:00:00'],
        ['startsBefore', 'data sem fuso', '2030-03-11T00:00:00'],
      ])('400 em %s com %s', async (param, _case, value) => {
        expect(await errorOf({ [param]: value })).toEqual(
          invalid(`${param} ${FORMAT_RULE}`),
        );
      });

      it.each(['startsFrom', 'startsBefore'])(
        '400 em %s com uma data que não existe',
        async (param) => {
          expect(await errorOf({ [param]: '2030-02-30T00:00:00Z' })).toEqual(
            invalid(`${param} precisa ser uma data que existe`),
          );
        },
      );

      it.each(['startsFrom', 'startsBefore'])(
        '400 em %s com um texto qualquer',
        async (param) => {
          const error = await errorOf({ [param]: 'amanhã' });

          expect(error).toMatchObject({
            status: 400,
            code: 'VALIDATION_FAILED',
          });
          expect(error.errors).toContain(`${param} ${FORMAT_RULE}`);
        },
      );

      it('400 com sort desconhecido', async () => {
        expect(await errorOf({ sort: 'PRICE_ASC' })).toEqual(
          invalid(
            'sort must be one of the following values: RECENT, STARTS_AT_ASC',
          ),
        );
      });

      it.each([
        ['iguais', DAY_START, DAY_START],
        ['invertidos', DAY_END, DAY_START],
      ])(
        '400 quando startsFrom e startsBefore são %s',
        async (_case, startsFrom, startsBefore) => {
          expect(await errorOf({ startsFrom, startsBefore })).toEqual(
            invalid(ORDER_MESSAGE),
          );
        },
      );
    });
  });

  describe('local da avaliação nas respostas', () => {
    const FULL_ADDRESS = 'Rua das Oficinas, 123, Centro, Barretos - SP';
    const AREA = { neighborhood: 'Centro', city: 'Barretos', state: 'SP' };

    /** Pedido com o local gravado direto no banco. */
    async function requestedWithPlace(): Promise<string> {
      const id = await requestedAppointment();
      await prisma.appointment.update({
        where: { id },
        data: {
          meetingAddress: FULL_ADDRESS,
          meetingNeighborhood: AREA.neighborhood,
          meetingCity: AREA.city,
          meetingState: AREA.state,
        },
      });
      return id;
    }

    function list(user: TestUser) {
      return request(app.getHttpServer()).get('/appointments').set(auth(user));
    }

    it.each(['BUYER', 'SELLER', 'INSPECTOR'] as const)(
      '%s vê só o bairro, a cidade e o estado no pedido, o endereço completo depois do aceite e de novo só o bairro, a cidade e o estado depois do cancelamento',
      async (role) => {
        const user = userFor(role);
        const id = await requestedWithPlace();
        /** O que o detalhe e a listagem mostram do local. */
        const place = async () => {
          const detail = (await getOne(user, id).expect(200)).body;
          const [item] = (await list(user).expect(200)).body.items;
          return [detail, item].map((body) => ({
            meetingAddress: body.meetingAddress,
            meetingArea: body.meetingArea,
          }));
        };
        const hidden = { meetingAddress: null, meetingArea: AREA };
        const shown = { meetingAddress: FULL_ADDRESS, meetingArea: AREA };

        expect(await place()).toEqual([hidden, hidden]);
        await act(inspector, id, 'accept').expect(200);
        expect(await place()).toEqual([shown, shown]);
        await act(buyer, id, 'cancel').expect(200);
        expect(await place()).toEqual([hidden, hidden]);
      },
    );

    it.each(['BUYER', 'SELLER', 'INSPECTOR'] as const)(
      '%s não vê o endereço completo em AWAITING_SELLER, só o bairro, a cidade e o estado (detalhe e listagem)',
      async (role) => {
        const user = userFor(role);
        const id = await awaitingSellerAppointment();
        expect(
          (await prisma.appointment.findUniqueOrThrow({ where: { id } }))
            .meetingAddress,
        ).not.toBeNull();

        const detail = (await getOne(user, id).expect(200)).body;
        const [item] = (await list(user).expect(200)).body.items;

        for (const body of [detail, item]) {
          expect(body).toMatchObject({
            status: 'AWAITING_SELLER',
            meetingAddress: null,
            meetingArea: AREA,
          });
        }
      },
    );

    describe('cópia feita no pedido', () => {
      const COPIED_ADDRESS =
        'Rua das Oficinas, 123, Galpão 2, Centro, Barretos - SP, CEP 14780-000';

      it('o pedido copia o endereço do avaliador, que aparece inteiro depois do aceite', async () => {
        const created = await requestAppointment(await createListing()).expect(
          201,
        );
        expect(created.body).toMatchObject({
          status: 'AWAITING_SELLER',
          meetingAddress: null,
          meetingArea: AREA,
        });
        await approveAsSeller(app, seller, created.body.id);

        const accepted = await act(inspector, created.body.id, 'accept').expect(
          200,
        );

        expect(accepted.body).toMatchObject({
          meetingAddress: COPIED_ADDRESS,
          meetingArea: AREA,
        });
      });

      it('o avaliador trocar o endereço do perfil não muda um agendamento já pedido', async () => {
        const id = await acceptedAppointment();
        await request(app.getHttpServer())
          .patch('/inspectors/me')
          .set(auth(inspector))
          .send({
            city: 'Ribeirão Preto',
            state: 'SP',
            address: {
              street: 'Avenida Nova',
              number: 'S/N',
              neighborhood: 'Jardim',
              zipCode: '14010000',
            },
          })
          .expect(200);

        const res = await getOne(buyer, id).expect(200);

        expect(res.body).toMatchObject({
          meetingAddress: COPIED_ADDRESS,
          meetingArea: AREA,
        });
      });
    });

    it('GET /appointments responde com Cache-Control: no-store', async () => {
      const res = await list(buyer).expect(200);

      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('GET /appointments/:id responde com Cache-Control: no-store', async () => {
      const id = await requestedAppointment();

      const res = await getOne(buyer, id).expect(200);

      expect(res.headers['cache-control']).toBe('no-store');
    });
  });

  describe('aprovação do vendedor (AWAITING_SELLER)', () => {
    /** Ordena as ações para comparar sem depender da ordem da resposta. */
    const byName = (a: string, b: string) => a.localeCompare(b);

    it('o vendedor aprova: 200 no formato do vendedor, REQUESTED, só CANCEL disponível', async () => {
      const id = await awaitingSellerAppointment();

      const res = await act(seller, id, 'seller-accept').expect(200);

      expect(res.body).toMatchObject({
        id,
        myRole: 'SELLER',
        status: 'REQUESTED',
        endedBy: null,
        meetingAddress: null,
        availableActions: ['CANCEL'],
      });
      expect(Object.keys(res.body).sort()).toEqual(KEYS_BY_ROLE.SELLER);
    });

    it('a aprovação grava sellerAcceptedAt no banco', async () => {
      const id = await awaitingSellerAppointment();

      await act(seller, id, 'seller-accept').expect(200);

      const saved = await prisma.appointment.findUniqueOrThrow({
        where: { id },
      });
      expect(saved.status).toBe('REQUESTED');
      expect(saved.sellerAcceptedAt).toBeInstanceOf(Date);
    });

    it('depois da aprovação, o avaliador vê o pedido com aceitar, recusar e cancelar', async () => {
      const id = await requestedAppointment();

      const res = await getOne(inspector, id).expect(200);

      expect(res.body.status).toBe('REQUESTED');
      expect([...res.body.availableActions].sort(byName)).toEqual(
        ['ACCEPT', 'CANCEL', 'DECLINE'].sort(byName),
      );
    });

    it('o vendedor recusa: 200 no formato do vendedor, DECLINED com endedBy SELLER e sem ações', async () => {
      const id = await awaitingSellerAppointment();

      const res = await act(seller, id, 'seller-decline').expect(200);

      expect(res.body).toMatchObject({
        id,
        myRole: 'SELLER',
        status: 'DECLINED',
        endedBy: 'SELLER',
        availableActions: [],
      });
    });

    it('depois da recusa do vendedor, o comprador pode pedir de novo (mesmo anúncio e avaliador)', async () => {
      const listingId = await createListing();
      const id = await awaitingSellerAppointment(listingId);
      await act(seller, id, 'seller-decline').expect(200);

      const res = await requestAppointment(listingId, hoursFromNow(96));

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('AWAITING_SELLER');
    });

    it.each([
      ['SELLER', ['SELLER_ACCEPT', 'SELLER_DECLINE']],
      ['BUYER', ['CANCEL']],
      ['INSPECTOR', ['CANCEL']],
    ] as const)(
      'em AWAITING_SELLER, %s vê o pedido com exatamente as ações %j',
      async (role, actions) => {
        const id = await awaitingSellerAppointment();

        const res = await getOne(userFor(role), id).expect(200);

        expect(res.body.status).toBe('AWAITING_SELLER');
        expect([...res.body.availableActions].sort(byName)).toEqual(
          [...actions].sort(byName),
        );
      },
    );

    it('o avaliador vê o pedido em AWAITING_SELLER na listagem', async () => {
      const id = await awaitingSellerAppointment();

      const res = await request(app.getHttpServer())
        .get('/appointments')
        .set(auth(inspector))
        .expect(200);

      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        id,
        myRole: 'INSPECTOR',
        status: 'AWAITING_SELLER',
        availableActions: ['CANCEL'],
      });
    });

    it('?status=AWAITING_SELLER traz só os que aguardam o vendedor', async () => {
      const waiting = await awaitingSellerAppointment();
      const otherListing = await createListing();
      await requestedAppointment(otherListing);

      const res = await request(app.getHttpServer())
        .get('/appointments')
        .query({ status: 'AWAITING_SELLER' })
        .set(auth(buyer))
        .expect(200);

      expect(res.body.total).toBe(1);
      expect(res.body.items[0]).toMatchObject({
        id: waiting,
        status: 'AWAITING_SELLER',
      });
    });

    it.each(['accept', 'decline'] as const)(
      'o avaliador não pode %s em AWAITING_SELLER: 409 INVALID_STATE e nada muda',
      async (action) => {
        const id = await awaitingSellerAppointment();

        const res = await act(inspector, id, action).expect(409);

        expect(errorCode(res)).toBe(ErrorCode.INVALID_STATE);
        expect(
          (await prisma.appointment.findUniqueOrThrow({ where: { id } }))
            .status,
        ).toBe('AWAITING_SELLER');
      },
    );

    it.each([
      ['BUYER', 'BUYER'],
      ['INSPECTOR', 'INSPECTOR'],
    ] as const)(
      '%s cancela em AWAITING_SELLER: CANCELLED com endedBy %s',
      async (role, endedBy) => {
        const id = await awaitingSellerAppointment();

        const res = await act(userFor(role), id, 'cancel').expect(200);

        expect(res.body).toMatchObject({ status: 'CANCELLED', endedBy });
      },
    );

    it('o vendedor não cancela em AWAITING_SELLER: 409 INVALID_STATE (ele recusa)', async () => {
      const id = await awaitingSellerAppointment();
      expect((await getOne(seller, id).expect(200)).body.status).toBe(
        'AWAITING_SELLER',
      );

      const res = await act(seller, id, 'cancel').expect(409);

      expect(errorCode(res)).toBe(ErrorCode.INVALID_STATE);
    });

    it.each([
      ['seller-accept', 'BUYER', 'Você não pode aprovar este agendamento'],
      ['seller-accept', 'INSPECTOR', 'Você não pode aprovar este agendamento'],
      ['seller-decline', 'BUYER', 'Você não pode recusar este agendamento'],
      ['seller-decline', 'INSPECTOR', 'Você não pode recusar este agendamento'],
    ] as const)(
      '%s por %s: 403 FORBIDDEN e nada muda',
      async (action, role, message) => {
        const id = await awaitingSellerAppointment();

        const res = await act(userFor(role), id, action).expect(403);

        expect(errorCode(res)).toBe(ErrorCode.FORBIDDEN);
        expect(res.body.message).toBe(message);
        expect(
          (await prisma.appointment.findUniqueOrThrow({ where: { id } }))
            .status,
        ).toBe('AWAITING_SELLER');
      },
    );

    it.each(['seller-accept', 'seller-decline'] as const)(
      '%s em REQUESTED (já aprovado): 409 INVALID_STATE',
      async (action) => {
        const id = await requestedAppointment();

        const res = await act(seller, id, action).expect(409);

        expect(errorCode(res)).toBe(ErrorCode.INVALID_STATE);
      },
    );
  });

  describe('POST /appointments: regras de confiança', () => {
    async function expectError(
      res: request.Response,
      statusCode: number,
      message: string,
    ): Promise<void> {
      expect(res.status).toBe(statusCode);
      expect(res.body.message).toBe(message);
      expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
      expect(await prisma.appointment.count()).toBe(0);
    }

    it.each(['2030-W02-4T14:00:00Z', '2030-010T14:00:00Z'])(
      'responde 400 (não 500) para startsAt ISO 8601 que não vira data válida: %s',
      async (startsAt) => {
        const listingId = await createListing();

        await expectError(
          await requestAppointment(listingId, startsAt),
          400,
          'startsAt inválido: use data e hora no formato aaaa-mm-ddThh:mm:ss com fuso (Z ou ±hh:mm)',
        );
      },
    );

    it('responde 404 "Anúncio não encontrado" quando o anúncio está PAUSED', async () => {
      const listingId = await createListing();
      await request(app.getHttpServer())
        .post(`/listings/${listingId}/pause`)
        .set(auth(seller))
        .expect(200);

      await expectError(
        await requestAppointment(listingId),
        404,
        'Anúncio não encontrado',
      );
    });

    it('responde 404 "Avaliador não encontrado" quando o avaliador não é verificado', async () => {
      const listingId = await createListing();
      const unverified = await registerAndLogin(
        app,
        'naoverificado@x.com',
        'Nico Não Verificado',
      );
      const profile = await request(app.getHttpServer())
        .post('/inspectors/me')
        .set(auth(unverified))
        .send(inspectorProfilePayload)
        .expect(201);

      const res = await requestAs(
        buyer,
        listingId,
        hoursFromNow(72),
        profile.body.id,
      );

      await expectError(res, 404, 'Avaliador não encontrado');
    });

    it('responde 403 quando o comprador é o vendedor do anúncio', async () => {
      const listingId = await createListing();

      await expectError(
        await requestAs(seller, listingId),
        403,
        'Você não pode agendar avaliação do seu próprio anúncio',
      );
    });

    it('responde 403 quando o avaliador é o próprio comprador', async () => {
      const listingId = await createListing();

      await expectError(
        await requestAs(inspector, listingId),
        403,
        'Você não pode agendar uma avaliação consigo mesmo',
      );
    });

    it('responde 409 quando o avaliador é o vendedor do anúncio', async () => {
      const inspectorsListing = await createListingAs(inspector);

      await expectError(
        await requestAs(buyer, inspectorsListing),
        409,
        'Este avaliador não está disponível para este anúncio',
      );
    });

    it('responde 400 com menos de 48 horas de antecedência', async () => {
      const listingId = await createListing();

      await expectError(
        await requestAppointment(listingId, hoursFromNow(47)),
        400,
        'O agendamento precisa de pelo menos 48 horas de antecedência',
      );
    });

    it('responde 400 com mais de 60 dias de antecedência', async () => {
      const listingId = await createListing();

      await expectError(
        await requestAppointment(listingId, hoursFromNow(60 * 24 + 1)),
        400,
        'O agendamento pode ser feito com no máximo 60 dias de antecedência',
      );
    });

    it('responde 400 quando startsAt não tem fuso horário', async () => {
      const listingId = await createListing();

      const res = await requestAppointment(
        listingId,
        hoursFromNow(72).replace('Z', ''),
      ).expect(400);

      expect(res.body.message).toBe('Dados inválidos');
      expect(res.body.errors).toEqual([
        'startsAt precisa ter fuso horário (Z ou ±hh:mm)',
      ]);
      expect(await prisma.appointment.count()).toBe(0);
    });

    it('responde 409 "Este avaliador está indisponível no momento" quando o preço do avaliador está abaixo do mínimo', async () => {
      const listingId = await createListing();
      // A API já bloqueia preço < 5000 no perfil: o valor antigo é posto direto no banco.
      await prisma.inspectorProfile.update({
        where: { id: inspector.profileId },
        data: { basePriceCents: 4999 },
      });

      await expectError(
        await requestAppointment(listingId),
        409,
        'Este avaliador está indisponível no momento',
      );
    });

    it('responde 409 quando o horário se sobrepõe a um agendamento ACCEPTED do mesmo avaliador', async () => {
      const listingId = await createListing();
      const other = await registerAndLogin(
        app,
        'outro@x.com',
        'Otto Comprador',
      );
      const startsAt = new Date(hoursFromNow(72));
      const taken = await requestAs(
        other,
        listingId,
        startsAt.toISOString(),
      ).expect(201);
      await approveAsSeller(app, seller, taken.body.id);
      await act(inspector, taken.body.id, 'accept').expect(200);

      const res = await requestAppointment(
        listingId,
        hoursFromNow(0.5, startsAt),
      );

      expect(res.status).toBe(409);
      expect(res.body.message).toBe(
        'O avaliador não está disponível nesse horário',
      );
      expect(await prisma.appointment.count()).toBe(1);
    });

    it(`responde 409 a pedido duplicado em andamento (prova que ${APPOINTMENT_OPEN_TRIPLET_INDEX} é o nome do índice da migration)`, async () => {
      const listingId = await createListing();
      await requestAppointment(listingId, hoursFromNow(72)).expect(201);

      const res = await requestAppointment(listingId, hoursFromNow(120));

      expect(res.status).toBe(409);
      expect(res.body.message).toBe(
        'Você já tem um agendamento em andamento para este anúncio com este avaliador',
      );
      expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
      expect(await prisma.appointment.count()).toBe(1);
    });
  });

  describe('whitelist dos campos', () => {
    it.each([
      ['status', 'ACCEPTED'],
      ['priceCents', 1],
      ['buyerId', '00000000-0000-4000-8000-000000000001'],
      ['sellerId', '00000000-0000-4000-8000-000000000002'],
    ])(
      'POST /appointments com %s responde 400 "Dados inválidos" e não cria nada',
      async (field, value) => {
        const listingId = await createListing();

        const res = await request(app.getHttpServer())
          .post('/appointments')
          .set(auth(buyer))
          .send({
            listingId,
            inspectorProfileId: inspector.profileId,
            startsAt: hoursFromNow(72),
            [field]: value,
          })
          .expect(400);

        expect(res.body.message).toBe('Dados inválidos');
        expect(Object.keys(res.body).sort()).toEqual(VALIDATION_ERROR_KEYS);
        expect(res.body.errors).toEqual([`property ${field} should not exist`]);
        expect(await prisma.appointment.count()).toBe(0);
      },
    );
  });

  describe('privacidade e estado', () => {
    it('terceiro (não participante) recebe 404 em GET /appointments/:id', async () => {
      const id = await requestedAppointment();
      const third = await registerAndLogin(
        app,
        'terceiro@x.com',
        'Tereza Terceira',
      );

      const res = await getOne(third, id).expect(404);

      expect(res.body.message).toBe(NOT_FOUND);
      expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
    });

    it.each([
      'accept',
      'decline',
      'cancel',
      'seller-accept',
      'seller-decline',
    ] as const)(
      'terceiro (não participante) recebe 404 em %s e nada muda',
      async (action) => {
        const id = await requestedAppointment();
        const third = await registerAndLogin(
          app,
          'terceiro@x.com',
          'Tereza Terceira',
        );

        const res = await act(third, id, action).expect(404);

        expect(res.body.message).toBe(NOT_FOUND);
        expect(
          (await prisma.appointment.findUniqueOrThrow({ where: { id } }))
            .status,
        ).toBe('REQUESTED');
      },
    );

    it.each(['BUYER', 'SELLER'] as const)(
      '%s recebe 403 ao tentar aceitar',
      async (role) => {
        const id = await requestedAppointment();

        const res = await act(userFor(role), id, 'accept').expect(403);

        expect(res.body.message).toBe('Você não pode aceitar este agendamento');
        expect(
          (await prisma.appointment.findUniqueOrThrow({ where: { id } }))
            .status,
        ).toBe('REQUESTED');
      },
    );

    it('cancel depois de CANCELLED responde 409 e mantém quem cancelou', async () => {
      const id = await requestedAppointment();
      await act(buyer, id, 'cancel').expect(200);

      const res = await act(seller, id, 'cancel').expect(409);

      expect(res.body.message).toBe('Ação não permitida no estado atual');
      const saved = await prisma.appointment.findUniqueOrThrow({
        where: { id },
      });
      expect(saved).toMatchObject({ status: 'CANCELLED', endedBy: 'BUYER' });
    });

    it('responde 400 quando o id não é uuid', async () => {
      const res = await getOne(buyer, 'nao-e-uuid').expect(400);

      expect(res.body.message).toBe('Identificador inválido');
      expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
    });

    it.each([
      ['get', '/appointments'],
      ['get', '/appointments/00000000-0000-4000-8000-000000000000'],
      ['post', '/appointments'],
      ['post', '/appointments/00000000-0000-4000-8000-000000000000/cancel'],
    ] as const)('responde 401 sem token em %s %s', async (method, path) => {
      const res = await request(app.getHttpServer())[method](path).expect(401);

      expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
    });
  });

  describe('concorrência (nunca 500)', () => {
    const ROUNDS = 6;

    it('dois accepts simultâneos de horários sobrepostos: um 200, um 409 e exatamente um ACCEPTED', async () => {
      const listingId = await createListing();
      const other = await registerAndLogin(
        app,
        'outro@x.com',
        'Otto Comprador',
      );
      for (let round = 0; round < ROUNDS; round++) {
        await prisma.appointment.deleteMany();
        const startsAt = new Date(hoursFromNow(72));
        const first = await requestAs(
          buyer,
          listingId,
          startsAt.toISOString(),
        ).expect(201);
        const second = await requestAs(
          other,
          listingId,
          hoursFromNow(0.5, startsAt),
        ).expect(201);
        await approveAsSeller(app, seller, first.body.id);
        await approveAsSeller(app, seller, second.body.id);

        const responses = await Promise.all([
          act(inspector, first.body.id, 'accept'),
          act(inspector, second.body.id, 'accept'),
        ]);

        const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
        expect(statuses, `rodada ${round}`).toEqual([200, 409]);
        const loser = responses.find((r) => r.status === 409);
        expect(errorCode(loser), `rodada ${round}`).toBe(
          ErrorCode.SLOT_UNAVAILABLE,
        );
        expect(
          await prisma.appointment.count({ where: { status: 'ACCEPTED' } }),
          `rodada ${round}`,
        ).toBe(1);
        expect(
          await prisma.appointment.count({ where: { status: 'REQUESTED' } }),
          `rodada ${round}`,
        ).toBe(1);
      }
    });

    it('accept e cancel simultâneos: estado final coerente com quem venceu (ACCEPTED ou CANCELLED)', async () => {
      // O comprador pode cancelar um ACCEPTED: se o accept terminar antes do
      // cancel ler, os dois dão 200 e o final é CANCELLED.
      const allowed = [
        { accept: 200, cancel: 409, final: 'ACCEPTED', endedBy: null },
        { accept: 409, cancel: 200, final: 'CANCELLED', endedBy: 'BUYER' },
        { accept: 200, cancel: 200, final: 'CANCELLED', endedBy: 'BUYER' },
      ];
      const listingId = await createListing();
      for (let round = 0; round < ROUNDS; round++) {
        await prisma.appointment.deleteMany();
        const id = await requestedAppointment(listingId);
        expect(
          (await prisma.appointment.findUniqueOrThrow({ where: { id } }))
            .status,
          `rodada ${round}`,
        ).toBe('REQUESTED');

        const [accepted, cancelled] = await Promise.all([
          act(inspector, id, 'accept'),
          act(buyer, id, 'cancel'),
        ]);

        const saved = await prisma.appointment.findUniqueOrThrow({
          where: { id },
        });
        expect(allowed, `rodada ${round}`).toContainEqual({
          accept: accepted.status,
          cancel: cancelled.status,
          final: saved.status,
          endedBy: saved.endedBy,
        });
        const conflicts = [accepted, cancelled]
          .filter((r) => r.status === 409)
          .map(errorCode);
        for (const code of conflicts)
          expect(RACE_CODES, `rodada ${round}`).toContain(code);
      }
    });

    it('aprovação do vendedor e cancelamento do comprador simultâneos: estado final coerente com quem venceu', async () => {
      // O comprador pode cancelar um REQUESTED: se a aprovação terminar antes
      // de o cancelamento ler, os dois dão 200 e o final é CANCELLED.
      const allowed = [
        { approve: 200, cancel: 409, final: 'REQUESTED', endedBy: null },
        { approve: 409, cancel: 200, final: 'CANCELLED', endedBy: 'BUYER' },
        { approve: 200, cancel: 200, final: 'CANCELLED', endedBy: 'BUYER' },
      ];
      const listingId = await createListing();
      for (let round = 0; round < ROUNDS; round++) {
        await prisma.appointment.deleteMany();
        const id = await awaitingSellerAppointment(listingId);
        expect(
          (await prisma.appointment.findUniqueOrThrow({ where: { id } }))
            .status,
          `rodada ${round}`,
        ).toBe('AWAITING_SELLER');

        const [approved, cancelled] = await Promise.all([
          act(seller, id, 'seller-accept'),
          act(buyer, id, 'cancel'),
        ]);

        const saved = await prisma.appointment.findUniqueOrThrow({
          where: { id },
        });
        expect(allowed, `rodada ${round}`).toContainEqual({
          approve: approved.status,
          cancel: cancelled.status,
          final: saved.status,
          endedBy: saved.endedBy,
        });
        const conflicts = [approved, cancelled]
          .filter((r) => r.status === 409)
          .map(errorCode);
        for (const code of conflicts)
          expect(RACE_CODES, `rodada ${round}`).toContain(code);
      }
    });

    it('dois POST iguais simultâneos: um 201, um 409 e um único registro', async () => {
      const listingId = await createListing();
      for (let round = 0; round < ROUNDS; round++) {
        await prisma.appointment.deleteMany();
        const startsAt = hoursFromNow(72);

        const responses = await Promise.all([
          requestAppointment(listingId, startsAt),
          requestAppointment(listingId, startsAt),
        ]);

        const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
        expect(statuses, `rodada ${round}`).toEqual([201, 409]);
        expect(responses.find((r) => r.status === 409)?.body.message).toBe(
          'Você já tem um agendamento em andamento para este anúncio com este avaliador',
        );
        expect(await prisma.appointment.count(), `rodada ${round}`).toBe(1);
      }
    });
  });
});
