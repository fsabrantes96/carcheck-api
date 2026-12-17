import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { CLOCK } from '../src/common/clock/clock.js';
import type { AppointmentStatus } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { FakeClock } from './support/fake-clock.js';
import {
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
 * Horários livres do avaliador (GET /inspectors/:id/available-slots) com o
 * relógio da aplicação controlado. Os esperados são instantes UTC escritos à
 * mão: de janeiro a março de 2030 Brasília está em -03:00 (sem horário de
 * verão), então o horário local H é H+3 em UTC. A antecedência mínima dos e2e
 * é 48h e a duração é 60 minutos.
 */
describe('GET /inspectors/:id/available-slots (e2e com FakeClock)', () => {
  // Terça-feira, 09:00 em Brasília. Antecedência de 48h: o primeiro
  // instante possível é quinta, 2030-01-03T12:00:00.000Z (09:00 local).
  const START = '2030-01-01T12:00:00.000Z';
  const TIME_ZONE = 'America/Sao_Paulo';

  let app: INestApplication<App>;
  let prisma: PrismaService;
  let clock: FakeClock;
  let seller: TestUser;
  let buyer: TestUser;
  let otherBuyer: TestUser;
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
    otherBuyer = await registerAndLogin(app, 'terceiro@x.com', 'Tereza');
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

  function getSlots(
    query: string,
    user: TestUser = buyer,
    profileId: string = inspector.profileId,
  ) {
    return request(app.getHttpServer())
      .get(`/inspectors/${profileId}/available-slots?${query}`)
      .set(auth(user));
  }

  function postAppointment(startsAt: string, user: TestUser = buyer) {
    return request(app.getHttpServer())
      .post('/appointments')
      .set(auth(user))
      .send({ listingId, inspectorProfileId: inspector.profileId, startsAt });
  }

  /** Início (UTC) do horário que começa às `localHour` do dia, em Brasília. */
  function at(day: string, localHour: number, minute = 0): string {
    const hour = String(localHour + 3).padStart(2, '0');
    return `${day}T${hour}:${String(minute).padStart(2, '0')}:00.000Z`;
  }

  /** Inícios (UTC) dos horários de hora em hora de `first` a `last` (hora local). */
  function starts(day: string, first = 8, last = 17): string[] {
    return Array.from({ length: last - first + 1 }, (_, i) =>
      at(day, first + i),
    );
  }

  function slotList(startsAt: string[]) {
    return startsAt.map((start) => ({
      startsAt: start,
      endsAt: new Date(new Date(start).getTime() + 3_600_000).toISOString(),
    }));
  }

  /** Grava um agendamento direto no banco, respeitando os CHECKs. */
  async function insertAppointment(options: {
    status: AppointmentStatus;
    startsAt: string;
    inspectorUserId?: string;
    buyerId?: string;
    expiresAt?: Date | null;
  }): Promise<void> {
    const { status } = options;
    const startsAt = new Date(options.startsAt);
    const hasDeadline = ['AWAITING_SELLER', 'REQUESTED'].includes(status);
    const ended = ['DECLINED', 'CANCELLED', 'EXPIRED'].includes(status);
    await prisma.appointment.create({
      data: {
        listingId,
        // Outro comprador: com o do teste, o pedido seguinte esbarraria no
        // APPOINTMENT_DUPLICATE antes de chegar à checagem do horário.
        buyerId: options.buyerId ?? otherBuyer.id,
        sellerId: seller.id,
        inspectorUserId: options.inspectorUserId ?? inspector.id,
        status,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
        expiresAt:
          options.expiresAt !== undefined
            ? options.expiresAt
            : hasDeadline
              ? new Date(clock.now().getTime() + 24 * 3_600_000)
              : null,
        meetingAddress: 'Rua das Oficinas, 123, Centro, Barretos - SP',
        priceCents: 15000,
        platformFeeBps: 1000,
        platformFeeCents: 1500,
        inspectorPayoutCents: 13500,
        endedBy: ended ? 'SYSTEM' : null,
      },
    });
  }

  describe('contrato da resposta', () => {
    it('responde 200 com timeZone, o intervalo e os horários, sem cache', async () => {
      const res = await getSlots('from=2030-01-08&days=1');

      expect({
        status: res.status,
        keys: Object.keys(res.body).sort(),
        slotKeys: Object.keys(res.body.slots?.[0] ?? {}).sort(),
        timeZone: res.body.timeZone,
        cache: res.headers['cache-control'],
      }).toEqual({
        status: 200,
        keys: ['from', 'slots', 'timeZone', 'to'],
        slotKeys: ['endsAt', 'startsAt'],
        timeZone: TIME_ZONE,
        cache: 'no-store',
      });
    });

    it('não traz nada sobre quem ocupa um horário', async () => {
      await insertAppointment({
        status: 'ACCEPTED',
        startsAt: at('2030-01-08', 9),
      });

      const res = await getSlots('from=2030-01-08&days=1');
      const text = JSON.stringify(res.body);

      expect({
        status: res.status,
        keys: Object.keys(res.body).sort(),
        leaks: [
          otherBuyer.id,
          seller.id,
          inspector.id,
          listingId,
          'ACCEPTED',
        ].filter((secret) => text.includes(secret)),
      }).toEqual({
        status: 200,
        keys: ['from', 'slots', 'timeZone', 'to'],
        leaks: [],
      });
    });

    it('sem token responde 401', async () => {
      const res = await request(app.getHttpServer()).get(
        `/inspectors/${inspector.profileId}/available-slots`,
      );

      expect({ status: res.status, code: res.body.code }).toEqual({
        status: 401,
        code: 'UNAUTHENTICATED',
      });
    });

    it('id que não é UUID responde 400 INVALID_ID', async () => {
      const res = await getSlots('', buyer, 'nao-e-uuid');

      expect({ status: res.status, code: res.body.code }).toEqual({
        status: 400,
        code: 'INVALID_ID',
      });
    });
  });

  describe('a grade', () => {
    it('de segunda a sábado, das 8h às 17h (começo), e o domingo vazio', async () => {
      const res = await getSlots('from=2030-01-07&days=7');

      expect({
        status: res.status,
        from: res.body.from,
        to: res.body.to,
        slots: res.body.slots,
      }).toEqual({
        status: 200,
        from: '2030-01-07',
        to: '2030-01-13',
        slots: slotList(
          ['07', '08', '09', '10', '11', '12'].flatMap((d) =>
            starts(`2030-01-${d}`),
          ),
        ),
      });
    });

    it('sem days, a consulta vale 7 dias', async () => {
      const res = await getSlots('from=2030-01-07');

      expect({ status: res.status, to: res.body.to }).toEqual({
        status: 200,
        to: '2030-01-13',
      });
    });

    it('o avaliador que consulta os próprios horários recebe a lista', async () => {
      const res = await getSlots('from=2030-01-08&days=1', inspector);

      expect({ status: res.status, slots: res.body.slots }).toEqual({
        status: 200,
        slots: slotList(starts('2030-01-08')),
      });
    });
  });

  describe('antecedência mínima e horizonte', () => {
    it('um horário exatamente na antecedência mínima aparece e o POST o aceita', async () => {
      const res = await getSlots('days=1');
      const first = '2030-01-03T12:00:00.000Z';

      expect({
        status: res.status,
        from: res.body.from,
        to: res.body.to,
        slots: res.body.slots,
      }).toEqual({
        status: 200,
        from: '2030-01-03',
        to: '2030-01-03',
        slots: slotList(starts('2030-01-03', 9, 17)),
      });
      await postAppointment(first).expect(201);
    });

    it('um milissegundo antes da antecedência mínima o horário não aparece e o POST o recusa', async () => {
      clock.set('2030-01-01T12:00:00.001Z');

      const res = await getSlots('days=1');
      const post = await postAppointment('2030-01-03T12:00:00.000Z');

      expect({
        status: res.status,
        slots: res.body.slots,
        post: [post.status, post.body.code],
      }).toEqual({
        status: 200,
        slots: slotList(starts('2030-01-03', 10, 17)),
        post: [400, 'INVALID_SCHEDULE'],
      });
    });

    it('from antes do primeiro dia possível anda o intervalo inteiro', async () => {
      const res = await getSlots('from=2030-01-01&days=2');

      expect({
        status: res.status,
        from: res.body.from,
        to: res.body.to,
        slots: res.body.slots,
      }).toEqual({
        status: 200,
        from: '2030-01-03',
        to: '2030-01-04',
        slots: slotList([
          ...starts('2030-01-03', 9, 17),
          ...starts('2030-01-04'),
        ]),
      });
    });

    it('um horário exatamente no horizonte de 60 dias aparece, o intervalo corta no último dia possível e o POST o aceita', async () => {
      const res = await getSlots('from=2030-03-02&days=3');

      expect({
        status: res.status,
        from: res.body.from,
        to: res.body.to,
        slots: res.body.slots,
      }).toEqual({
        status: 200,
        from: '2030-03-02',
        to: '2030-03-02',
        slots: slotList([
          '2030-03-02T11:00:00.000Z',
          '2030-03-02T12:00:00.000Z',
        ]),
      });
      await postAppointment('2030-03-02T12:00:00.000Z').expect(201);
    });

    it('um milissegundo depois do horizonte o horário não aparece e o POST o recusa', async () => {
      clock.set('2030-01-01T11:59:59.999Z');

      const res = await getSlots('from=2030-03-02&days=1');
      const post = await postAppointment('2030-03-02T12:00:00.000Z');

      expect({
        status: res.status,
        from: res.body.from,
        to: res.body.to,
        slots: res.body.slots,
        post: [post.status, post.body.code],
      }).toEqual({
        status: 200,
        from: '2030-03-02',
        to: '2030-03-02',
        slots: slotList(['2030-03-02T11:00:00.000Z']),
        post: [400, 'INVALID_SCHEDULE'],
      });
    });

    it('from depois do último dia possível responde 400 INVALID_SCHEDULE', async () => {
      const res = await getSlots('from=2030-03-03');

      expect({
        status: res.status,
        code: res.body.code,
        message: res.body.message,
      }).toEqual({
        status: 400,
        code: 'INVALID_SCHEDULE',
        message: 'from está além do horizonte de 60 dias',
      });
    });

    // 2030-01-02T00:30:00Z é 21h30 do dia 1 em Brasília: a data em UTC está
    // um dia à frente da data no fuso da grade.
    describe('dias no fuso da grade, e não em UTC', () => {
      beforeEach(() => {
        clock.set('2030-01-02T00:30:00.000Z');
      });

      it('o primeiro dia possível é a data de Brasília (3), e não a de UTC (4)', async () => {
        const res = await getSlots('days=2');

        expect({
          status: res.status,
          from: res.body.from,
          to: res.body.to,
          slots: res.body.slots,
        }).toEqual({
          status: 200,
          from: '2030-01-03',
          to: '2030-01-04',
          slots: slotList(starts('2030-01-04')),
        });
      });

      it('o último dia possível é a data de Brasília (2030-03-02): from em 2030-03-03 responde 400 INVALID_SCHEDULE', async () => {
        const res = await getSlots('from=2030-03-03');

        expect({ status: res.status, code: res.body.code }).toEqual({
          status: 400,
          code: 'INVALID_SCHEDULE',
        });
      });
    });
  });

  describe('ocupação', () => {
    const DAY = '2030-01-08';
    const NINE = at(DAY, 9);

    it.each([
      ['ACCEPTED', undefined],
      ['PAID', undefined],
      ['AWAITING_PAYMENT', new Date('2030-01-01T12:30:00.000Z')],
    ] as const)(
      '%s tira o horário da lista, e só ele',
      async (status, expiresAt) => {
        await insertAppointment({ status, startsAt: NINE, expiresAt });

        const res = await getSlots(`from=${DAY}&days=1`);

        expect({ status: res.status, slots: res.body.slots }).toEqual({
          status: 200,
          slots: slotList(starts(DAY).filter((start) => start !== NINE)),
        });
      },
    );

    it.each([
      [
        'AWAITING_PAYMENT vencido',
        'AWAITING_PAYMENT',
        new Date('2030-01-01T11:59:00.000Z'),
      ],
      [
        'AWAITING_PAYMENT com expiresAt igual ao relógio',
        'AWAITING_PAYMENT',
        new Date(START),
      ],
      ['AWAITING_SELLER', 'AWAITING_SELLER', undefined],
      ['REQUESTED', 'REQUESTED', undefined],
      ['DECLINED', 'DECLINED', undefined],
      ['CANCELLED', 'CANCELLED', undefined],
      ['EXPIRED', 'EXPIRED', undefined],
    ] as const)(
      '%s não tira o horário da lista',
      async (_name, status, expiresAt) => {
        await insertAppointment({ status, startsAt: NINE, expiresAt });

        const res = await getSlots(`from=${DAY}&days=1`);

        expect({ status: res.status, slots: res.body.slots }).toEqual({
          status: 200,
          slots: slotList(starts(DAY)),
        });
      },
    );

    it('um agendamento às 9h30 tira os horários das 9h e das 10h', async () => {
      await insertAppointment({
        status: 'ACCEPTED',
        startsAt: at(DAY, 9, 30),
      });

      const res = await getSlots(`from=${DAY}&days=1`);

      expect({ status: res.status, slots: res.body.slots }).toEqual({
        status: 200,
        slots: slotList(
          starts(DAY).filter(
            (start) => start !== at(DAY, 9) && start !== at(DAY, 10),
          ),
        ),
      });
    });

    it('agendamentos fora da grade (7h30 e 17h30) tiram os horários das 8h e das 17h', async () => {
      // O POST aceita qualquer horário, então um agendamento pode começar
      // antes das 8h ou terminar depois das 18h.
      await insertAppointment({
        status: 'ACCEPTED',
        startsAt: at(DAY, 7, 30),
      });
      await insertAppointment({
        status: 'ACCEPTED',
        startsAt: at(DAY, 17, 30),
        buyerId: buyer.id,
      });

      const res = await getSlots(`from=${DAY}&days=1`);

      expect({ status: res.status, slots: res.body.slots }).toEqual({
        status: 200,
        slots: slotList(starts(DAY, 9, 16)),
      });
    });

    it('o agendamento de outro avaliador não interfere', async () => {
      const other = await verifiedInspector(app, 'outro@x.com', 'Outro');
      await insertAppointment({
        status: 'ACCEPTED',
        startsAt: NINE,
        inspectorUserId: other.id,
      });

      const res = await getSlots(`from=${DAY}&days=1`);

      expect({ status: res.status, slots: res.body.slots }).toEqual({
        status: 200,
        slots: slotList(starts(DAY)),
      });
    });
  });

  describe('paridade com o POST /appointments', () => {
    const DAY = '2030-01-08';

    it.each([
      ['primeiro', 0],
      ['último', -1],
    ])('o %s horário devolvido é aceito pelo POST', async (_name, index) => {
      const res = await getSlots(`from=${DAY}&days=1`);
      const slot = res.body.slots?.at(index);

      expect(slot).toBeDefined();
      await postAppointment(slot.startsAt).expect(201);
    });

    it('um horário ocupado não é devolvido e o POST responde 409 SLOT_UNAVAILABLE', async () => {
      const nine = at(DAY, 9);
      await insertAppointment({ status: 'ACCEPTED', startsAt: nine });

      const res = await getSlots(`from=${DAY}&days=1`);
      const post = await postAppointment(nine);

      expect({
        listed: (res.body.slots ?? []).map(
          (s: { startsAt: string }) => s.startsAt,
        ),
        post: [post.status, post.body.code],
      }).toEqual({
        listed: starts(DAY).filter((start) => start !== nine),
        post: [409, 'SLOT_UNAVAILABLE'],
      });
    });
  });

  describe('entrada inválida', () => {
    it('from que não existe (30 de fevereiro) responde 400 VALIDATION_FAILED com a mensagem do campo', async () => {
      const res = await getSlots('from=2030-02-30');

      expect({
        status: res.status,
        code: res.body.code,
        errors: res.body.errors,
      }).toEqual({
        status: 400,
        code: 'VALIDATION_FAILED',
        errors: ['from precisa ser uma data que existe, no formato aaaa-mm-dd'],
      });
    });

    it('days acima de 14 responde 400 VALIDATION_FAILED com a mensagem do campo', async () => {
      const res = await getSlots('days=15');

      expect({
        status: res.status,
        code: res.body.code,
        errors: res.body.errors,
      }).toEqual({
        status: 400,
        code: 'VALIDATION_FAILED',
        errors: ['days precisa estar entre 1 e 14'],
      });
    });

    it('a entrada é conferida antes do avaliador: from inválido com avaliador inexistente responde 400', async () => {
      const res = await getSlots('from=2030-02-30', buyer, randomUUID());

      expect({ status: res.status, code: res.body.code }).toEqual({
        status: 400,
        code: 'VALIDATION_FAILED',
      });
    });
  });

  describe('avaliador que não pode receber pedido (mesmos erros do POST)', () => {
    it('avaliador inexistente responde 404 INSPECTOR_NOT_FOUND', async () => {
      const res = await getSlots('', buyer, randomUUID());

      expect({ status: res.status, code: res.body.code }).toEqual({
        status: 404,
        code: 'INSPECTOR_NOT_FOUND',
      });
    });

    it('avaliador não verificado responde 404 INSPECTOR_NOT_FOUND', async () => {
      await prisma.inspectorProfile.update({
        where: { id: inspector.profileId },
        data: { verified: false },
      });

      const res = await getSlots('');

      expect({ status: res.status, code: res.body.code }).toEqual({
        status: 404,
        code: 'INSPECTOR_NOT_FOUND',
      });
    });

    it('avaliador sem endereço responde 409 INSPECTOR_ADDRESS_MISSING', async () => {
      await removeAddress();

      const res = await getSlots('');

      expect({ status: res.status, code: res.body.code }).toEqual({
        status: 409,
        code: 'INSPECTOR_ADDRESS_MISSING',
      });
    });

    it('avaliador com preço abaixo do mínimo responde 409 INSPECTOR_UNAVAILABLE', async () => {
      await prisma.inspectorProfile.update({
        where: { id: inspector.profileId },
        data: { basePriceCents: 100 },
      });

      const res = await getSlots('');

      expect({ status: res.status, code: res.body.code }).toEqual({
        status: 409,
        code: 'INSPECTOR_UNAVAILABLE',
      });
    });

    it('com preço abaixo do mínimo e sem endereço, o preço vem primeiro, como no POST', async () => {
      await removeAddress();
      await prisma.inspectorProfile.update({
        where: { id: inspector.profileId },
        data: { basePriceCents: 100 },
      });

      const res = await getSlots('');

      expect({ status: res.status, code: res.body.code }).toEqual({
        status: 409,
        code: 'INSPECTOR_UNAVAILABLE',
      });
    });

    function removeAddress() {
      return prisma.inspectorProfile.update({
        where: { id: inspector.profileId },
        data: {
          addressStreet: null,
          addressNumber: null,
          addressComplement: null,
          addressNeighborhood: null,
          addressZipCode: null,
        },
      });
    }
  });
});
