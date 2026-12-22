import type { PrismaService } from '../prisma/prisma.service.js';
import type { FileStorage } from '../storage/file-storage.js';
import { ListingPhotosService } from './listing-photos.service.js';
import type { PhotoProcessor } from './photo-processor.js';

const code = (value: string) => ({ response: { code: value } });

function listing(overrides: Record<string, unknown> = {}) {
  return {
    id: 'l1',
    sellerId: 'u1',
    title: 'Gol 1.0 2018 completo',
    description: 'Único dono, revisões em dia, pneus novos.',
    priceCents: 4_500_000,
    city: 'Boituva',
    state: 'SP',
    status: 'ACTIVE',
    createdAt: new Date('2026-11-10T12:00:00.000Z'),
    seller: { name: 'Maria' },
    vehicle: null,
    photos: [],
    ...overrides,
  };
}

describe('ListingPhotosService', () => {
  /** Só o que o service usa fora da transação. */
  let prisma: {
    listing: {
      findUnique: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
    };
    $transaction: ReturnType<typeof vi.fn>;
  };
  /** O cliente da transação, separado: o que é do tx não passa pelo prisma. */
  let tx: {
    listingPhoto: {
      findMany: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      deleteMany: ReturnType<typeof vi.fn>;
    };
    $queryRaw: ReturnType<typeof vi.fn>;
  };
  let processor: { process: ReturnType<typeof vi.fn> };
  let storage: {
    save: ReturnType<typeof vi.fn>;
    read: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  let service: ListingPhotosService;

  /** O que a checagem antes de processar lê. */
  function preCheck(
    overrides: { sellerId?: string; status?: string; photos?: number } = {},
  ) {
    prisma.listing.findUnique.mockResolvedValue({
      sellerId: overrides.sellerId ?? 'u1',
      status: overrides.status ?? 'ACTIVE',
      _count: { photos: overrides.photos ?? 0 },
    });
  }

  /** A linha do anúncio lida com o lock, dentro da transação. */
  function locked(sellerId = 'u1', status = 'ACTIVE') {
    tx.$queryRaw.mockResolvedValue([{ sellerId, status }]);
  }

  const photosAt = (...positions: number[]) =>
    positions.map((position) => ({ id: `p${position}`, position }));

  const createdId = () =>
    (
      tx.listingPhoto.create.mock.calls[0]?.[0] as
        { data: { id: string } } | undefined
    )?.data.id;

  const deletedKeys = () =>
    storage.delete.mock.calls
      .map(([key]) => String(key))
      .sort((a, b) => a.localeCompare(b));

  /** O lock é o primeiro comando do tx: vem antes de cada um dos `others`. */
  function expectLockFirst(...others: ReturnType<typeof vi.fn>[]) {
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const [strings] = tx.$queryRaw.mock.calls[0] as [string[]];
    expect(strings.join('?')).toMatch(
      /FROM "Listing" WHERE "id" = \?\s+FOR NO KEY UPDATE\s*$/,
    );
    const lock = tx.$queryRaw.mock.invocationCallOrder[0]!;
    for (const other of others) {
      expect(lock).toBeLessThan(other.mock.invocationCallOrder[0]!);
    }
  }

  beforeEach(() => {
    prisma = {
      listing: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn() },
      $transaction: vi.fn(),
    };
    tx = {
      listingPhoto: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue({}),
        update: vi.fn().mockResolvedValue({}),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      $queryRaw: vi.fn(),
    };
    prisma.$transaction.mockImplementation(
      (run: (client: typeof tx) => Promise<unknown>) => run(tx),
    );
    prisma.listing.findUniqueOrThrow.mockResolvedValue(listing());
    preCheck();
    locked();
    processor = {
      process: vi.fn().mockResolvedValue({
        full: Buffer.from('full'),
        card: Buffer.from('card'),
        width: 800,
        height: 600,
      }),
    };
    storage = {
      save: vi.fn().mockResolvedValue(undefined),
      read: vi.fn(),
      delete: vi.fn().mockResolvedValue(undefined),
    };
    service = new ListingPhotosService(
      prisma as unknown as PrismaService,
      processor as unknown as PhotoProcessor,
      storage as unknown as FileStorage,
      { dir: 'uploads', baseUrl: 'http://api/photos' },
    );
  });

  const upload = () => service.upload('l1', 'u1', Buffer.from('entrada'));

  describe('upload', () => {
    it('grava as duas versões com o id da foto e põe a foto no fim', async () => {
      tx.listingPhoto.findMany.mockResolvedValue(photosAt(0, 4));

      await upload();

      const id = createdId();
      expect(id).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
      expect(storage.save.mock.calls).toEqual([
        [`${id}-full.webp`, Buffer.from('full')],
        [`${id}-card.webp`, Buffer.from('card')],
      ]);
      expect(tx.listingPhoto.create).toHaveBeenCalledWith({
        data: { id, listingId: 'l1', position: 5, width: 800, height: 600 },
      });
    });

    it('não processa a imagem de um anúncio de outro usuário', async () => {
      preCheck({ sellerId: 'outro' });
      locked('outro');

      await expect(upload()).rejects.toMatchObject(code('FORBIDDEN'));

      expect(processor.process).not.toHaveBeenCalled();
    });

    it('não processa a imagem de um anúncio que já tem 10 fotos', async () => {
      preCheck({ photos: 10 });
      tx.listingPhoto.findMany.mockResolvedValue(
        photosAt(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
      );

      await expect(upload()).rejects.toMatchObject(code('PHOTO_LIMIT_REACHED'));

      expect(processor.process).not.toHaveBeenCalled();
    });

    it.each([
      ['inexistente', 'LISTING_NOT_FOUND', null],
      [
        'arquivado',
        'INVALID_STATE',
        { sellerId: 'u1', status: 'ARCHIVED', _count: { photos: 0 } },
      ],
    ])(
      'não processa a imagem de um anúncio %s (%s)',
      async (_nome, expected, row) => {
        prisma.listing.findUnique.mockResolvedValue(row);
        tx.$queryRaw.mockResolvedValue(row ? [row] : []);

        await expect(upload()).rejects.toMatchObject(code(expected));

        expect(processor.process).not.toHaveBeenCalled();
      },
    );

    it('anúncio arquivado entre a checagem e o lock: 409 INVALID_STATE, sem criar a foto', async () => {
      locked('u1', 'ARCHIVED');

      await expect(upload()).rejects.toMatchObject(code('INVALID_STATE'));

      expect(tx.listingPhoto.create).not.toHaveBeenCalled();
    });

    it('10ª foto surgida entre a checagem e o lock: 409 PHOTO_LIMIT_REACHED', async () => {
      preCheck({ photos: 9 });
      tx.listingPhoto.findMany.mockResolvedValue(
        photosAt(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
      );

      await expect(upload()).rejects.toMatchObject(code('PHOTO_LIMIT_REACHED'));

      expect(tx.listingPhoto.create).not.toHaveBeenCalled();
    });

    it('trava o anúncio com FOR NO KEY UPDATE como primeiro comando da transação', async () => {
      await upload();

      expectLockFirst(tx.listingPhoto.findMany, tx.listingPhoto.create);
    });

    it('processa a imagem e grava os arquivos antes de abrir a transação', async () => {
      await upload();

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      const transaction = prisma.$transaction.mock.invocationCallOrder[0]!;
      expect(processor.process.mock.invocationCallOrder[0]).toBeLessThan(
        transaction,
      );
      expect(storage.save.mock.invocationCallOrder[1]).toBeLessThan(
        transaction,
      );
    });

    it('apaga os arquivos gravados quando a transação falha', async () => {
      tx.listingPhoto.create.mockRejectedValue(new Error('banco'));

      await expect(upload()).rejects.toThrow('banco');

      const id = createdId();
      expect(deletedKeys()).toEqual([`${id}-card.webp`, `${id}-full.webp`]);
    });

    it('apaga o que já gravou e não abre a transação quando o disco falha', async () => {
      storage.save
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('ENOSPC'));

      await expect(upload()).rejects.toThrow('ENOSPC');

      expect(storage.delete).toHaveBeenCalledTimes(2);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    const remove = () => service.remove('l1', 'u1', 'p1');

    it('trava o anúncio com FOR NO KEY UPDATE como primeiro comando da transação', async () => {
      await remove();

      expectLockFirst(tx.listingPhoto.deleteMany);
    });

    it('apaga a linha e depois os dois arquivos', async () => {
      await remove();

      expect(deletedKeys()).toEqual(['p1-card.webp', 'p1-full.webp']);
      expect(
        tx.listingPhoto.deleteMany.mock.invocationCallOrder[0],
      ).toBeLessThan(storage.delete.mock.invocationCallOrder[0]!);
    });

    it('não apaga os arquivos quando a transação falha', async () => {
      prisma.$transaction.mockImplementation(
        async (run: (client: typeof tx) => Promise<unknown>) => {
          await run(tx);
          throw new Error('commit');
        },
      );

      await expect(remove()).rejects.toThrow('commit');

      expect(storage.delete).not.toHaveBeenCalled();
    });

    it('foto que não existe no anúncio: 404 PHOTO_NOT_FOUND, sem apagar arquivo', async () => {
      tx.listingPhoto.deleteMany.mockResolvedValue({ count: 0 });

      await expect(remove()).rejects.toMatchObject(code('PHOTO_NOT_FOUND'));

      expect(storage.delete).not.toHaveBeenCalled();
    });
  });

  describe('reorder', () => {
    beforeEach(() => {
      tx.listingPhoto.findMany.mockResolvedValue(photosAt(0, 1));
    });

    it('trava o anúncio com FOR NO KEY UPDATE como primeiro comando da transação', async () => {
      await service.reorder('l1', 'u1', ['p1', 'p0']);

      expectLockFirst(tx.listingPhoto.findMany, tx.listingPhoto.update);
    });

    it('grava as posições na ordem pedida', async () => {
      await service.reorder('l1', 'u1', ['p1', 'p0']);

      expect(tx.listingPhoto.update.mock.calls).toEqual([
        [{ where: { id: 'p1' }, data: { position: 0 } }],
        [{ where: { id: 'p0' }, data: { position: 1 } }],
      ]);
    });

    it.each([
      ['falta uma foto', ['p0']],
      ['há uma foto de fora', ['p0', 'x']],
    ])(
      '409 STATE_CHANGED quando %s, sem gravar posição',
      async (_caso, ids) => {
        await expect(service.reorder('l1', 'u1', ids)).rejects.toMatchObject(
          code('STATE_CHANGED'),
        );

        expect(tx.listingPhoto.update).not.toHaveBeenCalled();
      },
    );
  });
});
