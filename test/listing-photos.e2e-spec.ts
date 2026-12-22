import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  listingPayload,
  registerAndLogin,
  VALIDATION_ERROR_KEYS,
} from './support/fixtures.js';
import type { TestUser } from './support/fixtures.js';
import { jpeg } from './support/images.js';
import { E2E_PHOTOS_BASE_URL } from './support/photos-dir.js';
import {
  closeTestApp,
  createTestApp,
  resetDatabase,
} from './support/test-app.js';

const MISSING_ID = '00000000-0000-4000-8000-000000000000';

interface Photo {
  id: string;
  width: number;
  height: number;
  cardUrl: string;
  fullUrl: string;
}

// A pasta que a aplicação usa (PHOTOS_DIR do vitest.config.e2e.ts). O teste
// roda num worker: não dá para recalculá-la pelo pid.
const filePath = (photoId: string, variant: string) =>
  join(process.env.PHOTOS_DIR!, `${photoId}-${variant}.webp`);

const filesOf = (photoId: string) =>
  ['card', 'full'].map((variant) => existsSync(filePath(photoId, variant)));

describe('Fotos do anúncio (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let seller: TestUser;
  let other: TestUser;
  let listingId: string;
  let image: Buffer;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    image = await jpeg(64, 48);
  });

  beforeEach(async () => {
    await resetDatabase(app);
    seller = await registerAndLogin(app, 'vendedor@x.com', 'Carlos Vendedor');
    other = await registerAndLogin(app, 'outro@x.com', 'Outro Usuário');
    listingId = await createListing(seller);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  const server = () => app.getHttpServer();
  const auth = (user: TestUser) => `Bearer ${user.token}`;

  async function createListing(user: TestUser): Promise<string> {
    const res = await request(server())
      .post('/listings')
      .set('Authorization', auth(user))
      .send(listingPayload())
      .expect(201);
    return (res.body as { id: string }).id;
  }

  function upload(id = listingId, user = seller, file: Buffer = image) {
    return request(server())
      .post(`/listings/${id}/photos`)
      .set('Authorization', auth(user))
      .attach('file', file, 'foto.jpg');
  }

  /** Envia `count` fotos e devolve a lista do anúncio depois da última. */
  async function addPhotos(
    count: number,
    id = listingId,
    user = seller,
  ): Promise<Photo[]> {
    let photos: Photo[] = [];
    for (let i = 0; i < count; i++) {
      const res = await upload(id, user);
      expect(res.status).toBe(201);
      photos = (res.body as { photos: Photo[] }).photos;
    }
    return photos;
  }

  const reorder = (body: object, id = listingId, user = seller) =>
    request(server())
      .put(`/listings/${id}/photos/order`)
      .set('Authorization', auth(user))
      .send(body);

  const removePhoto = (photoId: string, id = listingId, user = seller) =>
    request(server())
      .delete(`/listings/${id}/photos/${photoId}`)
      .set('Authorization', auth(user));

  const act = (action: string, id = listingId) =>
    request(server())
      .post(`/listings/${id}/${action}`)
      .set('Authorization', auth(seller));

  const archive = (id = listingId) =>
    request(server())
      .delete(`/listings/${id}`)
      .set('Authorization', auth(seller));

  const photoIdsInDb = async (id = listingId) =>
    (
      await prisma.listingPhoto.findMany({
        where: { listingId: id },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
      })
    ).map((p) => p.id);

  function expectValidation(res: request.Response, message: string) {
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: 'Dados inválidos',
    });
    expect(Object.keys(res.body as object).sort()).toEqual(
      VALIDATION_ERROR_KEYS,
    );
    expect((res.body as { errors: string[] }).errors).toContain(message);
  }

  describe('POST /listings/:id/photos', () => {
    it('201: devolve o anúncio com a foto, as URLs de PHOTOS_BASE_URL, e grava as duas versões', async () => {
      const res = await upload();

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ id: listingId, status: 'ACTIVE' });
      const [photo] = (res.body as { photos: Photo[] }).photos;
      expect(photo).toEqual({
        id: expect.any(String),
        width: 64,
        height: 48,
        cardUrl: `${E2E_PHOTOS_BASE_URL}/${photo!.id}/card`,
        fullUrl: `${E2E_PHOTOS_BASE_URL}/${photo!.id}/full`,
      });
      expect(filesOf(photo!.id)).toEqual([true, true]);
    });

    it('põe a foto nova no fim e mantém a primeira como capa', async () => {
      const [first] = await addPhotos(1);
      const photos = await addPhotos(1);

      expect(photos).toHaveLength(2);
      expect(photos[0]?.id).toBe(first?.id);
    });

    it('as fotos aparecem, na ordem, em GET /listings e GET /listings/:id', async () => {
      const ids = (await addPhotos(2)).map((p) => p.id);

      const one = await request(server()).get(`/listings/${listingId}`);
      const list = await request(server()).get('/listings');

      expect((one.body as { photos: Photo[] }).photos.map((p) => p.id)).toEqual(
        ids,
      );
      expect(
        (list.body as { items: { photos: Photo[] }[] }).items[0]?.photos.map(
          (p) => p.id,
        ),
      ).toEqual(ids);
    });

    it('arquivo que não é imagem aceita: 400 INVALID_PHOTO, sem criar a foto', async () => {
      const res = await upload(listingId, seller, Buffer.from('não é imagem'));

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        code: 'INVALID_PHOTO',
        message:
          'Envie uma imagem JPEG, PNG ou WebP válida, com no máximo 50 milhões de pixels',
      });
      expect(await photoIdsInDb()).toEqual([]);
    });

    it('sem arquivo (corpo JSON): 400 VALIDATION_FAILED com o motivo em errors', async () => {
      const res = await request(server())
        .post(`/listings/${listingId}/photos`)
        .set('Authorization', auth(seller))
        .send({});

      expectValidation(res, 'Envie o arquivo da foto no campo "file"');
    });

    it('arquivo em outro campo: 400 VALIDATION_FAILED, sem repetir o nome do campo', async () => {
      const res = await request(server())
        .post(`/listings/${listingId}/photos`)
        .set('Authorization', auth(seller))
        .attach('campo-do-cliente', image, 'foto.jpg');

      expectValidation(res, 'Campo de arquivo inesperado: use "file"');
      expect(res.text).not.toContain('campo-do-cliente');
    });

    it('dois arquivos: 400 VALIDATION_FAILED', async () => {
      const res = await upload().attach('file', image, 'outra.jpg');

      expectValidation(res, 'Envie um arquivo por vez');
    });

    it('campo de texto além do arquivo: 400 VALIDATION_FAILED', async () => {
      const res = await upload().field('titulo', 'x');

      expectValidation(res, 'Envie só o arquivo, sem outros campos');
    });

    it('multipart malformado: 400 INVALID_BODY', async () => {
      const res = await request(server())
        .post(`/listings/${listingId}/photos`)
        .set('Authorization', auth(seller))
        .set('Content-Type', 'multipart/form-data; boundary=x')
        .send(
          '--x\r\nContent-Disposition: form-data; name="file"; filename="a.jpg"\r\n\r\nabc',
        );

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        code: 'INVALID_BODY',
        message: 'Corpo da requisição inválido',
      });
    });

    it('boundary com espaços em volta do "=": 400 INVALID_BODY, não 500', async () => {
      const res = await request(server())
        .post(`/listings/${listingId}/photos`)
        .set('Authorization', auth(seller))
        .set('Content-Type', 'multipart/form-data; boundary = x')
        .send('--x--\r\n');

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        code: 'INVALID_BODY',
        message: 'Corpo da requisição inválido',
      });
    });

    it('multipart/mixed com Content-Length: 0: 415 UNSUPPORTED_MEDIA_TYPE em pt-BR', async () => {
      const res = await request(server())
        .post(`/listings/${listingId}/photos`)
        .set('Authorization', auth(seller))
        .set('Content-Type', 'multipart/mixed')
        .set('Content-Length', '0');

      expect(res.status).toBe(415);
      expect(res.body).toMatchObject({
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Formato da requisição não suportado',
      });
    });

    it('arquivo acima de 10 MB: 413 PAYLOAD_TOO_LARGE em pt-BR', async () => {
      // `resolves`: se o servidor fechar a conexão, a falha é de asserção.
      await expect(
        upload(listingId, seller, Buffer.alloc(10 * 1024 * 1024 + 1)),
      ).resolves.toMatchObject({
        status: 413,
        body: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Arquivo muito grande: no máximo 10 MB',
        },
      });
    });

    it('a 11ª foto: 409 PHOTO_LIMIT_REACHED', async () => {
      await addPhotos(10);

      const res = await upload();

      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({
        code: 'PHOTO_LIMIT_REACHED',
        message: 'O anúncio já tem o máximo de 10 fotos',
      });
    });

    it('dois envios simultâneos com 9 fotos: um 201, um 409 e ficam 10', async () => {
      await addPhotos(9);

      const responses = await Promise.all([upload(), upload()]);

      expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        201, 409,
      ]);
      expect(await photoIdsInDb()).toHaveLength(10);
    });

    it('envio que corre com o arquivamento não deixa foto no anúncio arquivado', async () => {
      for (let round = 0; round < 5; round++) {
        const id = await createListing(seller);

        const [sent, archived] = await Promise.all([upload(id), archive(id)]);

        expect([201, 409]).toContain(sent.status);
        expect(archived.status).toBe(204);
        expect(await photoIdsInDb(id)).toEqual([]);
      }
    });

    /** Os arquivos da pasta das fotos, para ver que nada sobrou. */
    const storedFiles = () =>
      existsSync(process.env.PHOTOS_DIR!)
        ? readdirSync(process.env.PHOTOS_DIR!).sort((a, b) =>
            a.localeCompare(b),
          )
        : [];

    /** Espera alguma conexão do banco atual ficar parada num lock. */
    async function expectSomeoneWaitingForLock() {
      const deadline = Date.now() + 3_000;
      let waiting = 0;
      while (waiting === 0 && Date.now() < deadline) {
        // Fora da transação do teste: dentro dela a visão ficaria congelada.
        const rows = await prisma.$queryRaw<{ pid: number }[]>`
          SELECT pid FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        waiting = rows.length;
        if (waiting === 0) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      }
      expect(waiting).toBeGreaterThan(0);
    }

    /**
     * Trava o anúncio numa transação do teste, aplica `change`, dispara o envio
     * e só confirma quando ele estiver esperando o lock. FOR NO KEY UPDATE, e
     * não FOR UPDATE: este faria o INSERT da foto esperar pela chave
     * estrangeira mesmo sem o lock do service.
     */
    async function uploadWhileLocked(
      id: string,
      change: (tx: Prisma.TransactionClient) => Promise<unknown>,
    ): Promise<request.Response> {
      let pending: Promise<request.Response> | undefined;
      await prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "Listing" WHERE "id" = ${id} FOR NO KEY UPDATE`;
          await change(tx);
          // A requisição do supertest só parte com o then.
          pending = upload(id).then((res) => res);
          await expectSomeoneWaitingForLock();
        },
        { timeout: 15_000 },
      );
      return pending!;
    }

    const photoRow = (position: number) => ({
      listingId,
      position,
      width: 64,
      height: 48,
    });

    it('envio que espera o lock e encontra a 10ª foto: 409 PHOTO_LIMIT_REACHED, sem sobrar arquivo', async () => {
      await prisma.listingPhoto.createMany({
        data: Array.from({ length: 9 }, (_, i) => photoRow(i)),
      });
      const before = storedFiles();

      const res = await uploadWhileLocked(listingId, (tx) =>
        tx.listingPhoto.create({ data: photoRow(9) }),
      );

      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'PHOTO_LIMIT_REACHED' });
      expect(await photoIdsInDb()).toHaveLength(10);
      expect(storedFiles()).toEqual(before);
    });

    it('envio que espera o lock e encontra o anúncio arquivado: 409 INVALID_STATE, sem linha nem arquivo', async () => {
      const before = storedFiles();

      const res = await uploadWhileLocked(listingId, (tx) =>
        tx.listing.update({
          where: { id: listingId },
          data: { status: 'ARCHIVED' },
        }),
      );

      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'INVALID_STATE' });
      expect(await photoIdsInDb()).toEqual([]);
      expect(storedFiles()).toEqual(before);
    });

    it('declara o limite próprio de 30 por minuto', async () => {
      const res = await upload();

      expect(res.headers['x-ratelimit-limit']).toBe('30');
    });
  });

  describe.each([
    ['POST photos', (id: string, user: TestUser) => upload(id, user)],
    [
      'PUT photos/order',
      (id: string, user: TestUser) => reorder({ photoIds: [] }, id, user),
    ],
    [
      'DELETE photos/:photoId',
      (id: string, user: TestUser) => removePhoto(MISSING_ID, id, user),
    ],
  ])('erros das rotas de escrita: %s', (_route, send) => {
    async function expectCode(
      req: PromiseLike<request.Response>,
      status: number,
      code: string,
    ) {
      const res = await req;
      expect({
        status: res.status,
        code: (res.body as { code?: string }).code,
      }).toEqual({ status, code });
    }

    it('anúncio inexistente: 404 LISTING_NOT_FOUND', async () => {
      await expectCode(send(MISSING_ID, seller), 404, 'LISTING_NOT_FOUND');
    });

    it('anúncio de outro usuário: 403 FORBIDDEN', async () => {
      await expectCode(send(listingId, other), 403, 'FORBIDDEN');
    });

    it('anúncio arquivado: 409 INVALID_STATE', async () => {
      expect((await archive()).status).toBe(204);

      await expectCode(send(listingId, seller), 409, 'INVALID_STATE');
    });

    it('token inválido: 401 UNAUTHENTICATED', async () => {
      await expectCode(
        send(listingId, { ...seller, token: 'x' }),
        401,
        'UNAUTHENTICATED',
      );
    });

    it('sem o cabeçalho Authorization: 401 UNAUTHENTICATED', async () => {
      await expectCode(
        send(listingId, seller).unset('Authorization'),
        401,
        'UNAUTHENTICATED',
      );
    });
  });

  describe('PUT /listings/:id/photos/order', () => {
    it('200: grava a ordem pedida, e a primeira passa a ser a capa', async () => {
      const [a, b, c] = (await addPhotos(3)).map((p) => p.id);

      const res = await reorder({ photoIds: [c, a, b!.toUpperCase()] });

      expect(res.status).toBe(200);
      expect((res.body as { photos: Photo[] }).photos.map((p) => p.id)).toEqual(
        [c, a, b],
      );
      expect(await photoIdsInDb()).toEqual([c, a, b]);
    });

    it.each([
      ['falta uma foto', (ids: string[]) => ids.slice(1)],
      ['há uma foto que não existe', (ids: string[]) => [...ids, MISSING_ID]],
    ])('409 STATE_CHANGED quando %s', async (_caso, build) => {
      const ids = (await addPhotos(2)).map((p) => p.id);

      const res = await reorder({ photoIds: build(ids) });

      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({
        code: 'STATE_CHANGED',
        message: 'As fotos do anúncio mudaram; recarregue e tente novamente',
      });
      expect(await photoIdsInDb()).toEqual(ids);
    });

    it.each([
      [
        'id repetido',
        { photoIds: [MISSING_ID, MISSING_ID] },
        'photoIds não pode repetir ids',
      ],
      [
        'id repetido com outra caixa',
        {
          photoIds: [
            'aaaaaaaa-0000-4000-8000-000000000000',
            'AAAAAAAA-0000-4000-8000-000000000000',
          ],
        },
        'photoIds não pode repetir ids',
      ],
      [
        'id que não é uuid',
        { photoIds: ['abc'] },
        'cada item de photoIds precisa ser um uuid',
      ],
      ['sem a lista', {}, 'photoIds precisa ser uma lista'],
      [
        'mais de 10 ids',
        {
          photoIds: Array.from(
            { length: 11 },
            (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          ),
        },
        'photoIds pode ter no máximo 10 itens',
      ],
    ])('400 VALIDATION_FAILED com %s', async (_caso, body, message) => {
      expectValidation(await reorder(body), message);
    });

    it('aceita a lista vazia num anúncio sem fotos', async () => {
      const res = await reorder({ photoIds: [] });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ photos: [] });
    });
  });

  describe('DELETE /listings/:id/photos/:photoId', () => {
    it('204: apaga a linha e os arquivos, e mantém as outras', async () => {
      const [a, b] = (await addPhotos(2)).map((p) => p.id);

      const res = await removePhoto(a!);

      expect(res.status).toBe(204);
      expect(await photoIdsInDb()).toEqual([b]);
      expect(filesOf(a!)).toEqual([false, false]);
      expect(filesOf(b!)).toEqual([true, true]);
    });

    it('foto que não existe: 404 PHOTO_NOT_FOUND', async () => {
      const res = await removePhoto(MISSING_ID);

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({
        code: 'PHOTO_NOT_FOUND',
        message: 'Foto não encontrada',
      });
    });

    it('foto do anúncio de outro usuário, pela rota do próprio anúncio: 404 e a foto continua', async () => {
      const otherListing = await createListing(other);
      const [theirs] = await addPhotos(1, otherListing, other);

      const res = await removePhoto(theirs!.id);

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ code: 'PHOTO_NOT_FOUND' });
      expect(await photoIdsInDb(otherListing)).toEqual([theirs!.id]);
      expect(filesOf(theirs!.id)).toEqual([true, true]);
    });
  });

  describe('ciclo de vida do anúncio', () => {
    it('arquivar apaga as linhas e os arquivos das fotos', async () => {
      const ids = (await addPhotos(2)).map((p) => p.id);

      const res = await archive();

      expect(res.status).toBe(204);
      expect(await photoIdsInDb()).toEqual([]);
      expect(ids.map(filesOf)).toEqual([
        [false, false],
        [false, false],
      ]);
    });

    it('pausar, reativar e marcar como vendido mantêm as fotos', async () => {
      const ids = (await addPhotos(1)).map((p) => p.id);

      for (const action of ['pause', 'activate', 'mark-sold']) {
        expect((await act(action)).status).toBe(200);
        expect(await photoIdsInDb()).toEqual(ids);
        expect(filesOf(ids[0]!)).toEqual([true, true]);
      }
    });
  });

  describe('GET /photos/:photoId/:variant', () => {
    const get = (photoId: string, variant: string) =>
      request(server()).get(`/photos/${photoId}/${variant}`);

    it.each(['card', 'full'])(
      'serve a versão %s sem token, como image/webp, com cache e CORP cross-origin',
      async (variant) => {
        const [photo] = await addPhotos(1);

        const res = await get(photo!.id, variant);

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toBe('image/webp');
        expect(res.headers['cache-control']).toBe('public, max-age=3600');
        expect(res.headers['cross-origin-resource-policy']).toBe(
          'cross-origin',
        );
        expect((res.body as Buffer).subarray(8, 12).toString('latin1')).toBe(
          'WEBP',
        );
      },
    );

    it('continua servindo a foto de um anúncio pausado', async () => {
      const [photo] = await addPhotos(1);
      expect((await act('pause')).status).toBe(200);

      expect((await get(photo!.id, 'card')).status).toBe(200);
    });

    it('as demais rotas continuam com CORP same-origin', async () => {
      const res = await request(server()).get('/listings');

      expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
    });

    async function expectPhotoNotFound(photoId: string) {
      const res = await get(photoId, 'card');

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({
        code: 'PHOTO_NOT_FOUND',
        message: 'Foto não encontrada',
      });
      expect(res.headers['cache-control']).toBe('no-store');
    }

    it('foto inexistente: 404 PHOTO_NOT_FOUND com no-store', async () => {
      await expectPhotoNotFound(MISSING_ID);
    });

    it('linha sem arquivo: 404 PHOTO_NOT_FOUND com no-store', async () => {
      const [photo] = await addPhotos(1);
      rmSync(filePath(photo!.id, 'card'));

      await expectPhotoNotFound(photo!.id);
    });

    it('id que não é uuid: 400 INVALID_ID', async () => {
      const res = await get('abc', 'card');

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ code: 'INVALID_ID' });
    });

    it('variante inválida: 400 VALIDATION_FAILED', async () => {
      expectValidation(
        await get(MISSING_ID, 'original'),
        'variant precisa ser card ou full',
      );
    });

    it('declara o limite próprio de 1000 por minuto', async () => {
      const res = await get(MISSING_ID, 'card');

      expect(res.headers['x-ratelimit-limit']).toBe('1000');
    });
  });
});
