import { inspect } from 'node:util';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { CLOCK } from '../src/common/clock/clock.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { attempt } from './support/attempt.js';
import type { Attempt } from './support/attempt.js';
import { FakeClock } from './support/fake-clock.js';
import {
  approveAsSeller,
  ERROR_KEYS,
  hoursFromNow,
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

/**
 * Laudo da avaliação, com o relógio da aplicação controlado (FakeClock no
 * lugar do CLOCK): o envio só vale a partir do startsAt.
 */
describe('Appointments: laudo (e2e)', () => {
  const START = '2030-01-01T12:00:00.000Z';
  const CONCLUSION = 'Carro em bom estado geral, vale a compra.';
  const ITEMS = ['ENGINE', 'BODYWORK_PAINT', 'SUSPENSION_BRAKES', 'DOCUMENTS'];
  const INSPECTOR_KEYS = [
    'availableActions',
    'buyer',
    'createdAt',
    'endedBy',
    'endsAt',
    'expiresAt',
    'id',
    'inspector',
    'inspectorPayoutCents',
    'listing',
    'meetingAddress',
    'meetingArea',
    'myRole',
    'platformFeeBps',
    'platformFeeCents',
    'priceCents',
    'seller',
    'startsAt',
    'status',
  ];

  type Role = 'BUYER' | 'SELLER' | 'INSPECTOR';
  const ROLES: Role[] = ['BUYER', 'SELLER', 'INSPECTOR'];

  let app: INestApplication<App>;
  let prisma: PrismaService;
  let clock: FakeClock;
  let seller: TestUser;
  let buyer: TestUser;
  let inspector: TestInspector;
  let outsider: TestUser;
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
    outsider = await registerAndLogin(app, 'intruso@x.com', 'Ian Intruso');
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

  function userFor(role: Role): TestUser {
    return { BUYER: buyer, SELLER: seller, INSPECTOR: inspector }[role];
  }

  function requestAppointment(startsAt = hoursFromNow(72, clock.now())) {
    return request(app.getHttpServer())
      .post('/appointments')
      .set(auth(buyer))
      .send({ listingId, inspectorProfileId: inspector.profileId, startsAt });
  }

  function act(user: TestUser, id: string, action: string) {
    return request(app.getHttpServer())
      .post(`/appointments/${id}/${action}`)
      .set(auth(user));
  }

  function submit(user: TestUser, id: string, body: object = validBody()) {
    return request(app.getHttpServer())
      .post(`/appointments/${id}/report`)
      .set(auth(user))
      .send(body);
  }

  function getReport(user: TestUser, id: string) {
    return request(app.getHttpServer())
      .get(`/appointments/${id}/report`)
      .set(auth(user));
  }

  function getOne(user: TestUser, id: string) {
    return request(app.getHttpServer())
      .get(`/appointments/${id}`)
      .set(auth(user));
  }

  const okItems = () => ITEMS.map((item) => ({ item, result: 'OK' }));

  /** Os 4 itens, com o segundo (lataria e pintura) trocado. */
  function withSecond(second: unknown): unknown[] {
    const items: unknown[] = okItems();
    items[1] = second;
    return items;
  }

  const attentionItem = (note: unknown, result = 'ATTENTION') => ({
    item: 'BODYWORK_PAINT',
    result,
    note,
  });

  function validBody() {
    return { items: okItems(), conclusion: CONCLUSION };
  }

  /** Agendamento confirmado (ACCEPTED), com o relógio ainda antes do início. */
  async function accepted(): Promise<{ id: string; startsAt: Date }> {
    const res = await requestAppointment().expect(201);
    const id = res.body.id as string;
    await approveAsSeller(app, seller, id);
    await act(inspector, id, 'accept').expect(200);
    return { id, startsAt: new Date(res.body.startsAt as string) };
  }

  /** ACCEPTED com o relógio um minuto depois do início. */
  async function started(): Promise<string> {
    const { id, startsAt } = await accepted();
    clock.set(new Date(startsAt.getTime() + 60_000));
    return id;
  }

  /** Laudo enviado. */
  async function completed(): Promise<string> {
    const id = await started();
    const res = await submit(inspector, id);
    expect(res.status).toBe(200);
    return id;
  }

  function expectError(
    res: request.Response,
    status: number,
    code: string,
    message: string,
  ): void {
    expect(res.status).toBe(status);
    expect(res.body).toMatchObject({ code, message });
    expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
  }

  async function statusOf(id: string): Promise<string> {
    const saved = await prisma.appointment.findUniqueOrThrow({ where: { id } });
    return saved.status;
  }

  describe('envio', () => {
    it('o avaliador envia o laudo: 200 no formato do avaliador e o agendamento fica COMPLETED, sem endedAt nem endedBy', async () => {
      const id = await started();

      const res = await submit(inspector, id);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id,
        myRole: 'INSPECTOR',
        status: 'COMPLETED',
        endedBy: null,
        priceCents: 15000,
        inspectorPayoutCents: 13500,
      });
      expect(Object.keys(res.body).sort()).toEqual(INSPECTOR_KEYS);
      expect(
        await prisma.appointment.findUniqueOrThrow({ where: { id } }),
      ).toMatchObject({ status: 'COMPLETED', endedAt: null, endedBy: null });
    });

    it('antes do startsAt: 409 REPORT_TOO_EARLY e o agendamento segue ACCEPTED', async () => {
      const { id, startsAt } = await accepted();
      clock.set(new Date(startsAt.getTime() - 1));

      const res = await submit(inspector, id);

      expectError(
        res,
        409,
        'REPORT_TOO_EARLY',
        'O laudo só pode ser enviado a partir do horário de início da avaliação',
      );
      expect(await statusOf(id)).toBe('ACCEPTED');
    });

    it('em ACCEPTED, o envio aparece nas ações do avaliador mesmo antes do startsAt, e não nas dos outros', async () => {
      const { id } = await accepted();

      const actions: Record<string, unknown> = {};
      for (const role of ROLES) {
        const res = await getOne(userFor(role), id).expect(200);
        actions[role] = [...(res.body.availableActions as string[])].sort();
      }

      expect(actions).toEqual({
        BUYER: ['CANCEL'],
        SELLER: ['CANCEL'],
        INSPECTOR: ['CANCEL', 'COMPLETE_WITH_REPORT'],
      });
    });

    it('em REQUESTED: 409 INVALID_STATE', async () => {
      const res = await requestAppointment().expect(201);
      const id = res.body.id as string;
      await approveAsSeller(app, seller, id);

      expectError(
        await submit(inspector, id),
        409,
        'INVALID_STATE',
        'Ação não permitida no estado atual',
      );
    });

    it('em CANCELLED: 409 INVALID_STATE', async () => {
      const { id, startsAt } = await accepted();
      await act(buyer, id, 'cancel').expect(200);
      clock.set(startsAt);

      expectError(
        await submit(inspector, id),
        409,
        'INVALID_STATE',
        'Ação não permitida no estado atual',
      );
    });

    it('segundo envio: 409 INVALID_STATE e o primeiro laudo não muda', async () => {
      const id = await completed();

      const res = await submit(inspector, id, {
        ...validBody(),
        conclusion: 'Outro parecer, diferente do primeiro.',
      });

      expectError(
        res,
        409,
        'INVALID_STATE',
        'Ação não permitida no estado atual',
      );
      const report = await getReport(inspector, id);
      expect(report.body).toMatchObject({ conclusion: CONCLUSION });
    });

    it('dois envios simultâneos: um 200 e um 409, com um laudo só', async () => {
      const id = await started();

      const responses = await Promise.all([
        submit(inspector, id),
        submit(inspector, id),
      ]);

      expect(responses.map((res) => res.status).sort((a, b) => a - b)).toEqual([
        200, 409,
      ]);
      const loser = responses.find((res) => res.status === 409);
      expect(['STATE_CHANGED', 'INVALID_STATE']).toContain(loser?.body.code);
      const [counts] = await prisma.$queryRaw<
        { reports: number; items: number }[]
      >`
        SELECT (SELECT count(*) FROM "InspectionReport")::int AS "reports",
               (SELECT count(*) FROM "InspectionReportItem")::int AS "items"`;
      expect(counts).toEqual({ reports: 1, items: 4 });
    });

    it.each(['BUYER', 'SELLER'] as const)(
      '%s não envia o laudo: 403',
      async (role) => {
        const id = await started();

        expectError(
          await submit(userFor(role), id),
          403,
          'FORBIDDEN',
          'Você não pode enviar o laudo deste agendamento',
        );
        expect(await statusOf(id)).toBe('ACCEPTED');
      },
    );

    it('quem não participa recebe 404 no envio', async () => {
      const id = await started();

      expectError(
        await submit(outsider, id),
        404,
        'APPOINTMENT_NOT_FOUND',
        'Agendamento não encontrado',
      );
    });
  });

  describe('validação do corpo (400, sem gravar)', () => {
    it.each<[string, object]>([
      ['falta um item', { items: ITEMS.slice(0, 3) }],
      [
        'item repetido',
        { items: withSecond({ item: 'ENGINE', result: 'OK' }) },
      ],
      [
        'item repetido com resultados diferentes',
        {
          items: withSecond({
            item: 'ENGINE',
            result: 'PROBLEM',
            note: 'Vazamento',
          }),
        },
      ],
      [
        'item a mais',
        { items: [...okItems(), { item: 'ENGINE', result: 'OK' }] },
      ],
      [
        'item desconhecido',
        { items: withSecond({ item: 'TIRES', result: 'OK' }) },
      ],
      [
        'resultado desconhecido',
        { items: withSecond({ item: 'BODYWORK_PAINT', result: 'GOOD' }) },
      ],
      [
        'chave desconhecida dentro de um item',
        {
          items: withSecond({
            item: 'BODYWORK_PAINT',
            result: 'OK',
            score: 10,
          }),
        },
      ],
      ['ATTENTION sem observação', { items: withSecond(attentionItem('')) }],
      [
        'PROBLEM com observação só de espaços',
        { items: withSecond(attentionItem('   ', 'PROBLEM')) },
      ],
      ['ATTENTION com note null', { items: withSecond(attentionItem(null)) }],
      [
        'PROBLEM com note null',
        { items: withSecond(attentionItem(null, 'PROBLEM')) },
      ],
      ['items que não é lista', { items: 'ENGINE' }],
      ['item que é texto', { items: withSecond('ENGINE') }],
      ['item que é nulo', { items: withSecond(null) }],
      ['item que é lista', { items: withSecond([]) }],
      [
        'observação com 501',
        { items: withSecond(attentionItem('a'.repeat(501))) },
      ],
      [
        'observação com 501 contando o U+FE0F',
        { items: withSecond(attentionItem(`${'a'.repeat(499)}❤\uFE0F`)) },
      ],
      ['parecer com 19', { conclusion: 'a'.repeat(19) }],
      ['parecer com 2001', { conclusion: 'a'.repeat(2001) }],
      [
        'parecer com 2001 contando o U+FE0F',
        { conclusion: `${'a'.repeat(1999)}❤\uFE0F` },
      ],
      ['campo desconhecido na raiz', { status: 'COMPLETED' }],
    ])('%s', async (_label, override) => {
      const id = await started();

      const res = await submit(inspector, id, { ...validBody(), ...override });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(Object.keys(res.body).sort()).toEqual(VALIDATION_ERROR_KEYS);
      expect(await statusOf(id)).toBe('ACCEPTED');
    });

    it.each([
      ['parecer com 20 e observação com 500', 20, 500, ''],
      ['parecer com 2000', 2000, 1, ''],
      [
        'parecer com 2000 e observação com 500 contando o U+FE0F',
        2000,
        500,
        '❤\uFE0F',
      ],
    ])(
      'no limite é aceito: %s',
      async (_label, conclusionLength, noteLength, tail) => {
        const id = await started();
        const text = (length: number) =>
          `${'a'.repeat(length - Array.from(tail).length)}${tail}`;

        const res = await submit(inspector, id, {
          items: withSecond(attentionItem(text(noteLength))),
          conclusion: text(conclusionLength),
        });

        expect(res.status).toBe(200);
      },
    );

    it('grava os textos sem os espaços das pontas e a observação vazia de um item OK como null', async () => {
      const id = await started();
      const items = [
        { item: 'ENGINE', result: 'OK', note: '' },
        attentionItem('  Risco na porta  '),
        { item: 'SUSPENSION_BRAKES', result: 'OK', note: '   ' },
        { item: 'DOCUMENTS', result: 'OK', note: null },
      ];

      const sent = await submit(inspector, id, {
        items,
        conclusion: `  ${CONCLUSION}  `,
      });

      expect(sent.status).toBe(200);
      const res = await getReport(buyer, id);
      expect(res.body).toMatchObject({
        conclusion: CONCLUSION,
        items: [
          { item: 'ENGINE', result: 'OK', note: null },
          {
            item: 'BODYWORK_PAINT',
            result: 'ATTENTION',
            note: 'Risco na porta',
          },
          { item: 'SUSPENSION_BRAKES', result: 'OK', note: null },
          { item: 'DOCUMENTS', result: 'OK', note: null },
        ],
      });
    });
  });

  describe('leitura', () => {
    it.each(ROLES)(
      '%s lê o laudo: 200, no-store, sem ids de usuário e sem valores',
      async (role) => {
        const id = await completed();
        const sentAt = clock.now().toISOString();

        const res = await getReport(userFor(role), id);

        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.body).toEqual({
          appointmentId: id,
          items: ITEMS.map((item) => ({ item, result: 'OK', note: null })),
          conclusion: CONCLUSION,
          submittedAt: sentAt,
        });
      },
    );

    it.each(ROLES)(
      'sem laudo, %s recebe 404 REPORT_NOT_FOUND',
      async (role) => {
        const { id } = await accepted();

        expectError(
          await getReport(userFor(role), id),
          404,
          'REPORT_NOT_FOUND',
          'Laudo não encontrado',
        );
      },
    );

    it('quem não participa recebe o mesmo 404 com e sem laudo', async () => {
      const { id, startsAt } = await accepted();
      const before = await getReport(outsider, id);
      clock.set(startsAt);
      await submit(inspector, id);
      const after = await getReport(outsider, id);

      for (const res of [before, after]) {
        expectError(
          res,
          404,
          'APPOINTMENT_NOT_FOUND',
          'Agendamento não encontrado',
        );
      }
    });
  });

  describe('depois do laudo', () => {
    it('o agendamento continua sem preço para o vendedor e com o endereço completo', async () => {
      const id = await completed();

      const res = await getOne(seller, id);

      expect(res.body).toMatchObject({
        status: 'COMPLETED',
        meetingAddress: expect.stringContaining('Rua das Oficinas'),
      });
      expect(res.body).not.toHaveProperty('priceCents');
    });

    it('ninguém cancela: 409 INVALID_STATE para os três', async () => {
      const id = await completed();

      for (const role of ROLES) {
        expectError(
          await act(userFor(role), id, 'cancel'),
          409,
          'INVALID_STATE',
          'Ação não permitida no estado atual',
        );
      }
    });

    it('vender o anúncio não mexe no agendamento concluído', async () => {
      const id = await completed();

      await request(app.getHttpServer())
        .post(`/listings/${listingId}/mark-sold`)
        .set(auth(seller))
        .expect(200);

      expect(
        await prisma.appointment.findUniqueOrThrow({ where: { id } }),
      ).toMatchObject({ status: 'COMPLETED', endedBy: null });
    });

    it('o comprador pode pedir outra avaliação ao mesmo avaliador para o mesmo anúncio', async () => {
      await completed();

      const res = await requestAppointment();

      expect(res.status).toBe(201);
    });
  });

  it('antes do laudo, um ACCEPTED continua cancelável depois do startsAt', async () => {
    const id = await started();

    const res = await act(buyer, id, 'cancel');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'CANCELLED', endedBy: 'BUYER' });
  });

  describe('CHECKs do banco, por SQL direto', () => {
    /** Uma gravação direta: o texto do erro do banco, ou 'gravou'. */
    function outcome(result: Attempt<unknown>): string {
      return result.ok ? 'gravou' : inspect(result.error, { depth: 10 });
    }

    async function insertReport(conclusion: string) {
      const res = await requestAppointment().expect(201);
      const id = randomUUID();
      const written = await attempt(
        () => prisma.$executeRaw`
          INSERT INTO "InspectionReport" ("id", "appointmentId", "conclusion")
          VALUES (${id}, ${res.body.id as string}, ${conclusion})`,
      );
      return { id, written };
    }

    function insertItem(
      reportId: string,
      result: 'OK' | 'ATTENTION',
      note: string | null,
    ) {
      return attempt(
        () => prisma.$executeRaw`
          INSERT INTO "InspectionReportItem" ("reportId", "item", "result", "note")
          VALUES (${reportId}, 'ENGINE', ${result}::"InspectionResult", ${note})`,
      );
    }

    it.each([20, 2000])('aceita um parecer com %i', async (length) => {
      const { written } = await insertReport('a'.repeat(length));

      expect(outcome(written)).toBe('gravou');
    });

    it('recusa um parecer com 19', async () => {
      const { written } = await insertReport('a'.repeat(19));

      expect(outcome(written)).toContain('InspectionReport_conclusion_chk');
    });

    it('recusa um parecer com 2001', async () => {
      const { written } = await insertReport('a'.repeat(2001));

      expect(outcome(written)).toContain('InspectionReport_conclusion_chk');
    });

    it('recusa ATTENTION sem observação', async () => {
      const { id, written } = await insertReport(CONCLUSION);
      expect(outcome(written)).toBe('gravou');

      expect(outcome(await insertItem(id, 'ATTENTION', null))).toContain(
        'InspectionReportItem_note_required_chk',
      );
    });

    it('aceita uma observação com 500', async () => {
      const { id, written } = await insertReport(CONCLUSION);
      expect(outcome(written)).toBe('gravou');

      expect(outcome(await insertItem(id, 'OK', 'a'.repeat(500)))).toBe(
        'gravou',
      );
    });

    it('recusa uma observação com 501', async () => {
      const { id, written } = await insertReport(CONCLUSION);
      expect(outcome(written)).toBe('gravou');

      expect(outcome(await insertItem(id, 'OK', 'a'.repeat(501)))).toContain(
        'InspectionReportItem_note_chk',
      );
    });

    it('recusa uma observação só com espaços', async () => {
      const { id, written } = await insertReport(CONCLUSION);
      expect(outcome(written)).toBe('gravou');

      expect(outcome(await insertItem(id, 'OK', '   '))).toContain(
        'InspectionReportItem_note_chk',
      );
    });
  });
});
