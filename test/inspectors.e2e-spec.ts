import { inspect } from 'node:util';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { CITY_MAX_LENGTH } from '../src/common/limits.js';
import { isPgError } from '../src/common/prisma/prisma-errors.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  hoursFromNow,
  inspectorAddressPayload,
  inspectorProfilePayload,
  listingPayload,
  registerAndLogin,
  VALIDATION_ERROR_KEYS,
  verifiedInspector,
} from './support/fixtures.js';
import type { TestUser } from './support/fixtures.js';
import {
  closeTestApp,
  createTestApp,
  resetDatabase,
} from './support/test-app.js';

describe('Inspectors (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let user: TestUser;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await resetDatabase(app);
    user = await registerAndLogin(app, 'avaliador@x.com', 'João Avaliador');
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  function createProfile() {
    return request(app.getHttpServer())
      .post('/inspectors/me')
      .set('Authorization', `Bearer ${user.token}`)
      .send(inspectorProfilePayload);
  }

  it('cria o perfil com 201 e verified = false', async () => {
    const res = await createProfile().expect(201);

    expect(res.body).toMatchObject({
      name: 'João Avaliador',
      city: 'Barretos',
      basePriceCents: 15000,
      verified: false,
    });
  });

  it('não lista em GET /inspectors um perfil recém-criado (não verificado)', async () => {
    await createProfile().expect(201);

    const res = await request(app.getHttpServer())
      .get('/inspectors')
      .expect(200);

    expect(res.body).toEqual({ items: [], total: 0, page: 1, limit: 20 });
  });

  it('lista em GET /inspectors o perfil depois de marcado como verificado no banco', async () => {
    const created = await createProfile().expect(201);
    await prisma.inspectorProfile.update({
      where: { id: created.body.id },
      data: { verified: true },
    });

    const res = await request(app.getHttpServer())
      .get('/inspectors')
      .expect(200);

    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({
      id: created.body.id,
      verified: true,
    });
  });

  it('responde 403 em GET /inspectors/me para usuário sem a role INSPECTOR', async () => {
    const res = await request(app.getHttpServer())
      .get('/inspectors/me')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(403);

    expect(res.body.message).toBe('Sem permissão para esta ação');
  });

  it('libera GET /inspectors/me com o mesmo token logo depois de criar o perfil (role lida do banco)', async () => {
    await request(app.getHttpServer())
      .get('/inspectors/me')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(403);
    const created = await createProfile().expect(201);

    const res = await request(app.getHttpServer())
      .get('/inspectors/me')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200);

    expect(res.body.id).toBe(created.body.id);
  });

  it('criações simultâneas do perfil dão um 201 e um 409, sem duplicar a role (risco 19)', async () => {
    const responses = await Promise.all([createProfile(), createProfile()]);

    const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
    const conflict = responses.find((r) => r.status === 409);
    expect(conflict?.body.message).toBe('Você já possui perfil de avaliador');
    expect(
      await prisma.inspectorProfile.count({ where: { userId: user.id } }),
    ).toBe(1);
    const saved = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(saved.roles).toEqual(['USER', 'INSPECTOR']);
  });

  it.each([
    'bio',
    'specialties',
    'city',
    'state',
    'serviceRadiusKm',
    'basePriceCents',
  ])(
    'PATCH /inspectors/me com %s null responde 400 VALIDATION_FAILED (nunca 500)',
    async (field) => {
      await createProfile().expect(201);

      const res = await request(app.getHttpServer())
        .patch('/inspectors/me')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ [field]: null });

      expect({ status: res.status, code: res.body.code }).toEqual({
        status: 400,
        code: 'VALIDATION_FAILED',
      });
    },
  );

  describe('endereço do avaliador', () => {
    /** Campos do endereço que só o próprio avaliador vê. */
    const HIDDEN = ['street', 'number', 'complement', 'zipCode'];
    const ADDRESS = { ...inspectorAddressPayload, zipCode: '14780000' };

    const auth = () => ({ Authorization: `Bearer ${user.token}` });

    function post(address: unknown) {
      return request(app.getHttpServer())
        .post('/inspectors/me')
        .set(auth())
        .send({ ...inspectorProfilePayload, address });
    }

    function patch(body: Record<string, unknown>) {
      return request(app.getHttpServer())
        .patch('/inspectors/me')
        .set(auth())
        .send(body);
    }

    function getMine() {
      return request(app.getHttpServer()).get('/inspectors/me').set(auth());
    }

    async function createWithAddress(): Promise<string> {
      const res = await post(inspectorAddressPayload);
      expect(res.status).toBe(201);
      return res.body.id as string;
    }

    /** Perfil anterior ao endereço: gravado no banco sem as colunas. */
    async function createWithoutAddress(): Promise<string> {
      const fields = inspectorProfilePayload;
      const profile = await prisma.inspectorProfile.create({
        data: {
          bio: fields.bio,
          city: fields.city,
          state: fields.state,
          serviceRadiusKm: fields.serviceRadiusKm,
          basePriceCents: fields.basePriceCents,
          specialties: ['ENGINE'],
          userId: user.id,
        },
      });
      await prisma.user.update({
        where: { id: user.id },
        data: { roles: ['USER', 'INSPECTOR'] },
      });
      return profile.id;
    }

    /** O corpo mostra o bairro e nada mais do endereço. */
    function expectOnlyNeighborhood(body: unknown, neighborhood: string) {
      expect(body).toMatchObject({ neighborhood });
      for (const key of ['address', ...HIDDEN])
        expect(body).not.toHaveProperty(key);
    }

    it('POST sem address responde 400 e não cria o perfil', async () => {
      const res = await post(undefined);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await prisma.inspectorProfile.count()).toBe(0);
    });

    it('POST com address responde 201 só com o bairro, e GET /inspectors/me traz o endereço completo (CEP só com dígitos)', async () => {
      const created = await post(inspectorAddressPayload);

      expect(created.status).toBe(201);
      expectOnlyNeighborhood(created.body, 'Centro');
      const mine = await getMine();
      expect(mine.status).toBe(200);
      expect(mine.body).toMatchObject({ neighborhood: 'Centro' });
      expect(mine.body.address).toEqual(ADDRESS);
    });

    it('GET /inspectors/me responde com Cache-Control: no-store (o endereço completo não fica em cache)', async () => {
      await createWithAddress();

      const res = await getMine();

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('POST com campo desconhecido no address responde 400', async () => {
      const res = await post({ ...inspectorAddressPayload, country: 'Brasil' });

      expect(res.status).toBe(400);
      expect(res.body.errors).toEqual([
        'address.property country should not exist',
      ]);
    });

    it('PATCH com address inteiro troca o endereço e responde só com o bairro', async () => {
      await createWithAddress();

      const res = await patch({
        city: 'Ribeirão Preto',
        state: 'SP',
        address: {
          ...inspectorAddressPayload,
          neighborhood: 'Jardim',
          complement: undefined, // fora do JSON
        },
      });

      expect(res.status).toBe(200);
      expectOnlyNeighborhood(res.body, 'Jardim');
      expect((await getMine()).body.address).toEqual({
        ...ADDRESS,
        neighborhood: 'Jardim',
        complement: null,
      });
    });

    it('PATCH com city, state e address mantém o perfil verificado', async () => {
      const id = await createWithAddress();
      await prisma.inspectorProfile.update({
        where: { id },
        data: { verified: true },
      });

      const res = await patch({
        city: 'Ribeirão Preto',
        state: 'SP',
        address: { ...inspectorAddressPayload, street: 'Avenida Nova' },
      });

      expect(res.status).toBe(200);
      expect(res.body.verified).toBe(true);
      const saved = await prisma.inspectorProfile.findUniqueOrThrow({
        where: { id },
      });
      expect(saved.verified).toBe(true);
    });

    it('PATCH sem address mantém o endereço', async () => {
      await createWithAddress();

      const res = await patch({ basePriceCents: 20000 });

      expect(res.status).toBe(200);
      expect((await getMine()).body.address).toEqual(ADDRESS);
    });

    it.each([
      ['só city', { city: 'Ribeirão Preto' }],
      ['só state', { state: 'MG' }],
      [
        'só address',
        { address: { ...inspectorAddressPayload, street: 'Avenida Nova' } },
      ],
    ])(
      'PATCH com %s responde 400 VALIDATION_FAILED e não altera nada',
      async (_name, body) => {
        await createWithAddress();

        const res = await patch(body);

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(res.body.errors).toEqual([
          'city, state e address precisam ser enviados juntos',
        ]);
        expect((await getMine()).body).toMatchObject({
          city: 'Barretos',
          state: 'SP',
          address: ADDRESS,
        });
      },
    );

    it('PATCH com address pela metade responde 400 e não altera nada', async () => {
      await createWithAddress();

      const res = await patch({ address: { street: 'Avenida Nova' } });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.errors).toContain('address.zipCode must be a string');
      expect((await getMine()).body.address).toEqual(ADDRESS);
    });

    it('PATCH com address null responde 400 VALIDATION_FAILED e não apaga o endereço', async () => {
      await createWithAddress();

      const res = await patch({ address: null });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.errors).toContain('address must be an object');
      expect((await getMine()).body.address).toEqual(ADDRESS);
    });

    it('GET /inspectors mostra o bairro e nunca o endereço completo', async () => {
      const id = await createWithAddress();
      await prisma.inspectorProfile.update({
        where: { id },
        data: { verified: true },
      });

      const res = await request(app.getHttpServer()).get('/inspectors');

      expect(res.body.items).toHaveLength(1);
      expectOnlyNeighborhood(res.body.items[0], 'Centro');
    });

    it('perfil sem endereço: fora da lista, e address null em GET /inspectors/me', async () => {
      const id = await createWithoutAddress();
      await prisma.inspectorProfile.update({
        where: { id },
        data: { verified: true },
      });

      const list = await request(app.getHttpServer()).get('/inspectors');
      const mine = await getMine();

      expect(list.body).toMatchObject({ items: [], total: 0 });
      expect(mine.body).toMatchObject({
        id,
        neighborhood: null,
        address: null,
      });
    });

    it('GET /inspectors/:id de um verificado sem endereço responde 200 com neighborhood null', async () => {
      const id = await createWithoutAddress();
      await prisma.inspectorProfile.update({
        where: { id },
        data: { verified: true },
      });

      const res = await request(app.getHttpServer()).get(`/inspectors/${id}`);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id, neighborhood: null });
    });

    describe('CHECK InspectorProfile_address_chk (banco)', () => {
      /** UPDATE direto das colunas; devolve o erro, ou null se gravou. */
      function writeAddress(
        id: string,
        columns: Record<string, string | null>,
      ): Promise<unknown> {
        return prisma.$executeRaw`
          UPDATE "InspectorProfile"
          SET "addressStreet" = ${columns.street},
              "addressNumber" = ${columns.number},
              "addressComplement" = ${columns.complement},
              "addressNeighborhood" = ${columns.neighborhood},
              "addressZipCode" = ${columns.zipCode}
          WHERE "id" = ${id}`.then(
          () => null,
          (reason: unknown) => reason,
        );
      }

      it.each(['street', 'number', 'neighborhood', 'zipCode'])(
        'recusa o endereço sem %s',
        async (field) => {
          const id = await createWithoutAddress();

          const error = await writeAddress(id, { ...ADDRESS, [field]: null });

          expect(isPgError(error, '23514')).toBe(true);
          expect(inspect(error, { depth: 10 })).toContain(
            'InspectorProfile_address_chk',
          );
        },
      );

      it.each([
        ['inteiro', ADDRESS],
        ['inteiro sem complement', { ...ADDRESS, complement: null }],
        [
          'todo nulo',
          {
            street: null,
            number: null,
            complement: null,
            neighborhood: null,
            zipCode: null,
          },
        ],
        [
          'todo nulo, com complement',
          {
            street: null,
            number: null,
            complement: 'Galpão 2',
            neighborhood: null,
            zipCode: null,
          },
        ],
      ])('aceita o endereço %s', async (_name, columns) => {
        const id = await createWithoutAddress();

        expect(await writeAddress(id, columns)).toBeNull();
      });
    });
  });

  describe('comissão por perfil', () => {
    it('GET /inspectors/me traz platformFeeBps 1000 e estimatedPayoutCents 13500', async () => {
      await createProfile().expect(201);

      const res = await request(app.getHttpServer())
        .get('/inspectors/me')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      expect(res.body).toMatchObject({
        basePriceCents: 15000,
        platformFeeBps: 1000,
        estimatedPayoutCents: 13500,
      });
    });

    it('GET /inspectors (lista pública) não traz platformFeeBps nem estimatedPayoutCents', async () => {
      const created = await createProfile().expect(201);
      await prisma.inspectorProfile.update({
        where: { id: created.body.id },
        data: { verified: true },
      });

      const res = await request(app.getHttpServer())
        .get('/inspectors')
        .expect(200);

      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).not.toHaveProperty('platformFeeBps');
      expect(res.body.items[0]).not.toHaveProperty('estimatedPayoutCents');
    });

    it('POST /inspectors/me com basePriceCents 4999 responde 400 e não cria o perfil', async () => {
      const res = await request(app.getHttpServer())
        .post('/inspectors/me')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ ...inspectorProfilePayload, basePriceCents: 4999 })
        .expect(400);

      expect(res.body.message).toBe(
        'O preço base precisa ser de pelo menos 5000 centavos (R$ 50,00)',
      );
      expect(
        await prisma.inspectorProfile.count({ where: { userId: user.id } }),
      ).toBe(0);
    });
  });

  describe('GET /inspectors/:id', () => {
    const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
    const NOT_FOUND = {
      statusCode: 404,
      code: 'INSPECTOR_NOT_FOUND',
      message: 'Avaliador não encontrado',
    };

    function getOne(id: string) {
      return request(app.getHttpServer()).get(`/inspectors/${id}`);
    }

    /** O corpo de erro sem o que muda de uma requisição para outra. */
    function stable(body: Record<string, unknown>) {
      return { ...body, path: undefined, timestamp: undefined };
    }

    it('responde 200 com exatamente os campos públicos, sem endereço, e-mail nem comissão', async () => {
      const inspector = await verifiedInspector(
        app,
        'verificado@x.com',
        'Ana Verificada',
      );

      const res = await getOne(inspector.profileId);

      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual([
        'basePriceCents',
        'bio',
        'city',
        'id',
        'name',
        'neighborhood',
        'serviceRadiusKm',
        'specialties',
        'state',
        'verified',
      ]);
      expect(res.body).toMatchObject({
        id: inspector.profileId,
        name: 'Ana Verificada',
        neighborhood: 'Centro',
        verified: true,
      });
      const json = JSON.stringify(res.body);
      for (const hidden of [
        'Rua das Oficinas',
        '"123"',
        'Galpão 2',
        '14780',
        'verificado@x.com',
      ])
        expect(json).not.toContain(hidden);
    });

    it('responde 404 INSPECTOR_NOT_FOUND para um id que não existe', async () => {
      const res = await getOne(UNKNOWN_ID);

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject(NOT_FOUND);
    });

    it('responde ao não verificado o mesmo 404 de um id que não existe', async () => {
      const created = await createProfile().expect(201);

      const unverified = await getOne(created.body.id as string);
      const missing = await getOne(UNKNOWN_ID);

      expect(unverified.status).toBe(404);
      expect(unverified.body).toMatchObject(NOT_FOUND);
      expect(stable(unverified.body)).toEqual(stable(missing.body));
    });

    it('responde o mesmo 404 ao próprio dono do perfil não verificado', async () => {
      const created = await createProfile().expect(201);

      const res = await getOne(created.body.id as string).set(
        'Authorization',
        `Bearer ${user.token}`,
      );

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject(NOT_FOUND);
    });

    it('responde 400 INVALID_ID para um id que não é uuid', async () => {
      const res = await getOne('nao-e-uuid');

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        code: 'INVALID_ID',
        message: 'Identificador inválido',
      });
    });

    it('não captura o GET /inspectors/me: sem token responde 401', async () => {
      const res = await request(app.getHttpServer()).get('/inspectors/me');

      expect(res.status).toBe(401);
      expect(res.body.code).toBe('UNAUTHENTICATED');
    });
  });

  describe('GET /inspectors paginado (risco 10)', () => {
    const SAME_INSTANT = new Date('2026-11-10T12:00:00.000Z');

    function list(query: Record<string, unknown> = {}) {
      return request(app.getHttpServer()).get('/inspectors').query(query);
    }

    /** Cria avaliadores verificados e devolve os ids de perfil. */
    async function verifiedMany(count: number): Promise<string[]> {
      const ids: string[] = [];
      for (let n = 1; n <= count; n++) {
        ids.push(
          (
            await verifiedInspector(
              app,
              `verificado${n}@x.com`,
              `Avaliador ${n}`,
            )
          ).profileId,
        );
      }
      return ids;
    }

    it('responde { items, total, page, limit } com os padrões page 1 e limit 20', async () => {
      await verifiedMany(1);

      const res = await list().expect(200);

      expect(Object.keys(res.body).sort()).toEqual([
        'items',
        'limit',
        'page',
        'total',
      ]);
      expect(res.body).toMatchObject({ total: 1, page: 1, limit: 20 });
      expect(res.body.items).toHaveLength(1);
    });

    it('pagina com page e limit sem repetir nem perder perfis, e o total conta todos', async () => {
      const ids = await verifiedMany(5);

      const pages = await Promise.all(
        [1, 2, 3].map((page) => list({ page, limit: 2 }).expect(200)),
      );

      expect(pages.map((p) => p.body.items.length)).toEqual([2, 2, 1]);
      expect(pages.map((p) => p.body.total)).toEqual([5, 5, 5]);
      expect(pages[2].body).toMatchObject({ page: 3, limit: 2 });
      const seen = pages.flatMap((p) =>
        p.body.items.map((i: { id: string }) => i.id),
      );
      expect(new Set(seen)).toEqual(new Set(ids));
      expect(seen).toHaveLength(5);
    });

    it('página além do fim responde 200 com items vazio e o total', async () => {
      await verifiedMany(3);

      const res = await list({ page: 10, limit: 2 }).expect(200);

      expect(res.body).toEqual({ items: [], total: 3, page: 10, limit: 2 });
    });

    it('aceita os limites page=200 e limit=50', async () => {
      const res = await list({ page: 200, limit: 50 }).expect(200);

      expect(res.body).toEqual({ items: [], total: 0, page: 200, limit: 50 });
    });

    it('aceita os limites page=1 e limit=1', async () => {
      await verifiedMany(2);

      const res = await list({ page: 1, limit: 1 }).expect(200);

      expect(res.body).toMatchObject({ total: 2, page: 1, limit: 1 });
      expect(res.body.items).toHaveLength(1);
    });

    it.each([
      [{ page: 0 }, 'page must not be less than 1'],
      [{ page: 201 }, 'page must not be greater than 200'],
      [{ limit: 0 }, 'limit must not be less than 1'],
      [{ limit: 51 }, 'limit must not be greater than 50'],
      [{ page: 1.5 }, 'page must be an integer number'],
      [{ limit: 'abc' }, 'limit must be an integer number'],
    ])('responde 400 no formato de validação com %o', async (query, error) => {
      const res = await list(query).expect(400);

      expect(res.body.message).toBe('Dados inválidos');
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(Object.keys(res.body).sort()).toEqual(VALIDATION_ERROR_KEYS);
      expect(res.body.errors).toContain(error);
    });

    it('continua listando só os verificados: o não verificado não entra nos itens nem no total', async () => {
      const verified = await verifiedMany(2);
      await createProfile().expect(201);

      const res = await list().expect(200);

      expect(res.body.total).toBe(2);
      expect(new Set(res.body.items.map((i: { id: string }) => i.id))).toEqual(
        new Set(verified),
      );
    });

    it('ordena por createdAt desc', async () => {
      const [older, newer] = await verifiedMany(2);
      await prisma.inspectorProfile.update({
        where: { id: older },
        data: { createdAt: new Date('2026-01-01T00:00:00.000Z') },
      });
      await prisma.inspectorProfile.update({
        where: { id: newer },
        data: { createdAt: new Date('2026-02-01T00:00:00.000Z') },
      });

      const res = await list().expect(200);

      expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([
        newer,
        older,
      ]);
    });

    it('com createdAt empatado, limit=1 percorre os perfis em id desc, sem repetir, e repete a mesma ordem', async () => {
      await verifiedMany(5);
      await prisma.inspectorProfile.updateMany({
        data: { createdAt: SAME_INSTANT },
      });
      // A ordem esperada é a do próprio banco por id desc (colação do Postgres).
      const expected = (
        await prisma.inspectorProfile.findMany({
          orderBy: { id: 'desc' },
          select: { id: true },
        })
      ).map((p) => p.id);

      const walk = async () => {
        const ids: string[] = [];
        for (let page = 1; page <= 5; page++) {
          const res = await list({ page, limit: 1 }).expect(200);
          ids.push(...res.body.items.map((i: { id: string }) => i.id));
        }
        return ids;
      };

      expect(await walk()).toEqual(expected);
      expect(await walk()).toEqual(expected);
    });
  });

  describe('GET /inspectors: quem pode receber pedido, filtros e ordem', () => {
    function list(query: Record<string, unknown> = {}) {
      return request(app.getHttpServer()).get('/inspectors').query(query);
    }

    function idsOf(res: request.Response): string[] {
      return (res.body.items as { id: string }[]).map((i) => i.id);
    }

    let next = 0;
    /** Avaliador verificado, com endereço e preço de 15000, salvo o que vier em `profile`. */
    function inspector(profile: Partial<typeof inspectorProfilePayload> = {}) {
      next += 1;
      return verifiedInspector(
        app,
        `lista${next}@x.com`,
        `Avaliador ${next}`,
        profile,
      );
    }

    it('lista só quem pode receber pedido: fora o sem endereço, o abaixo do mínimo e o não verificado', async () => {
      const available = await inspector();
      const atMinimum = await inspector({ basePriceCents: 5000 });
      const noAddress = await inspector();
      const belowMinimum = await inspector();
      await prisma.inspectorProfile.update({
        where: { id: noAddress.profileId },
        data: {
          addressStreet: null,
          addressNumber: null,
          addressComplement: null,
          addressNeighborhood: null,
          addressZipCode: null,
        },
      });
      await prisma.inspectorProfile.update({
        where: { id: belowMinimum.profileId },
        data: { basePriceCents: 4999 },
      });
      await createProfile().expect(201);

      const res = await list().expect(200);

      expect({ ids: new Set(idsOf(res)), total: res.body.total }).toEqual({
        ids: new Set([available.profileId, atMinimum.profileId]),
        total: 2,
      });
      const json = JSON.stringify(res.body);
      for (const hidden of [
        available.email,
        'Rua das Oficinas',
        'Galpão 2',
        '14780',
      ])
        expect(json).not.toContain(hidden);
    });

    it('a lista e o POST /appointments concordam: quem aparece recebe pedido (201), e quem não aparece recebe a recusa do perfil', async () => {
      const seller = await registerAndLogin(app, 'vendedor@x.com', 'Vendedor');
      const buyer = await registerAndLogin(app, 'comprador@x.com', 'Comprador');
      const listing = await request(app.getHttpServer())
        .post('/listings')
        .set('Authorization', `Bearer ${seller.token}`)
        .send(listingPayload())
        .expect(201);
      const complete = await inspector();
      const noAddress = await inspector();
      const belowMinimum = await inspector();
      await prisma.inspectorProfile.update({
        where: { id: noAddress.profileId },
        data: {
          addressStreet: null,
          addressNumber: null,
          addressComplement: null,
          addressNeighborhood: null,
          addressZipCode: null,
        },
      });
      await prisma.inspectorProfile.update({
        where: { id: belowMinimum.profileId },
        data: { basePriceCents: 4999 },
      });
      const unverified = (await createProfile().expect(201)).body.id as string;
      const listed = new Set(idsOf(await list().expect(200)));

      async function outcome(profileId: string) {
        const res = await request(app.getHttpServer())
          .post('/appointments')
          .set('Authorization', `Bearer ${buyer.token}`)
          .send({
            listingId: listing.body.id,
            inspectorProfileId: profileId,
            startsAt: hoursFromNow(72),
          });
        return {
          listed: listed.has(profileId),
          status: res.status,
          code: res.body.code,
        };
      }

      expect({
        complete: await outcome(complete.profileId),
        noAddress: await outcome(noAddress.profileId),
        belowMinimum: await outcome(belowMinimum.profileId),
        unverified: await outcome(unverified),
      }).toEqual({
        complete: { listed: true, status: 201 },
        noAddress: {
          listed: false,
          status: 409,
          code: 'INSPECTOR_ADDRESS_MISSING',
        },
        belowMinimum: {
          listed: false,
          status: 409,
          code: 'INSPECTOR_UNAVAILABLE',
        },
        unverified: {
          listed: false,
          status: 404,
          code: 'INSPECTOR_NOT_FOUND',
        },
      });
    });

    it('filtra por cidade sem diferenciar maiúsculas, e o total acompanha', async () => {
      const barretos = await inspector({ city: 'Barretos' });
      await inspector({ city: 'Franca' });

      const res = await list({ city: 'bARRETOS' });

      expect({
        status: res.status,
        ids: res.body.items && idsOf(res),
        total: res.body.total,
      }).toEqual({ status: 200, ids: [barretos.profileId], total: 1 });
    });

    it('o acento conta no filtro de cidade', async () => {
      const saoPaulo = await inspector({ city: 'São Paulo' });

      const withoutAccent = await list({ city: 'Sao Paulo' });
      const withAccent = await list({ city: 'São Paulo' });

      expect({
        withoutAccent: [withoutAccent.status, withoutAccent.body.total],
        withAccent: [withAccent.status, withAccent.body.total],
        ids: withAccent.body.items && idsOf(withAccent),
      }).toEqual({
        withoutAccent: [200, 0],
        withAccent: [200, 1],
        ids: [saoPaulo.profileId],
      });
    });

    it('ignora os espaços das pontas da cidade, e cidade só com espaços não filtra', async () => {
      const barretos = await inspector({ city: 'Barretos' });
      const franca = await inspector({ city: 'Franca' });

      const trimmed = await list({ city: '  Barretos ' });
      const blank = await list({ city: '   ' });

      expect({
        trimmed: [trimmed.status, trimmed.body.items && idsOf(trimmed)],
        blank: [blank.status, blank.body.items && new Set(idsOf(blank))],
      }).toEqual({
        trimmed: [200, [barretos.profileId]],
        blank: [200, new Set([barretos.profileId, franca.profileId])],
      });
    });

    it('não mistura cidade igual de outro estado, e o estado vale em minúsculas', async () => {
      const bomJesusSp = await inspector({ city: 'Bom Jesus', state: 'SP' });
      const bomJesusRj = await inspector({ city: 'Bom Jesus', state: 'RJ' });

      const both = await list({ city: 'Bom Jesus' });
      const onlyRj = await list({ city: 'Bom Jesus', state: 'rj' });

      expect({
        both: [both.status, both.body.items && new Set(idsOf(both))],
        onlyRj: [
          onlyRj.status,
          onlyRj.body.items && idsOf(onlyRj),
          onlyRj.body.total,
        ],
      }).toEqual({
        both: [200, new Set([bomJesusSp.profileId, bomJesusRj.profileId])],
        onlyRj: [200, [bomJesusRj.profileId], 1],
      });
    });

    it('PRICE_ASC ordena por preço e percorre as páginas sem repetir nem perder ninguém, com preços iguais', async () => {
      const prices = [9000, 7000, 7000, 7000, 12000];
      for (const basePriceCents of prices) await inspector({ basePriceCents });
      await prisma.inspectorProfile.updateMany({
        data: { createdAt: new Date('2026-11-10T12:00:00.000Z') },
      });
      // Com o preço e o createdAt iguais, o id desc decide (colação do Postgres).
      const expected = (
        await prisma.inspectorProfile.findMany({
          orderBy: [{ basePriceCents: 'asc' }, { id: 'desc' }],
          select: { id: true },
        })
      ).map((p) => p.id);

      const walk = async () => {
        const items: { id: string; basePriceCents: number }[] = [];
        for (let page = 1; page <= 3; page++) {
          const res = await list({
            sort: 'PRICE_ASC',
            page,
            limit: 2,
          }).expect(200);
          expect(res.body.total).toBe(5);
          items.push(...res.body.items);
        }
        return items;
      };

      const first = await walk();
      expect(first.map((i) => i.basePriceCents)).toEqual([
        7000, 7000, 7000, 9000, 12000,
      ]);
      expect(first.map((i) => i.id)).toEqual(expected);
      expect((await walk()).map((i) => i.id)).toEqual(expected);
    });

    it.each([
      [
        { sort: 'PRICE_DESC' },
        /^sort must be one of the following values: RECENT, PRICE_ASC$/,
      ],
      [{ state: 'XX' }, /^state must be one of the following values: AC, AL, /],
      [
        { city: 'a'.repeat(CITY_MAX_LENGTH + 1) },
        new RegExp(
          `^city must be shorter than or equal to ${CITY_MAX_LENGTH} characters$`,
        ),
      ],
    ])(
      'responde 400 VALIDATION_FAILED com a mensagem do próprio campo para %o',
      async (query, message) => {
        const res = await list(query);

        expect({ status: res.status, code: res.body.code }).toEqual({
          status: 400,
          code: 'VALIDATION_FAILED',
        });
        expect(res.body.errors).toContainEqual(expect.stringMatching(message));
      },
    );
  });
});
