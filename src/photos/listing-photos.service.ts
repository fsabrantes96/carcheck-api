import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import { PHOTOS_PER_LISTING_MAX } from '../common/limits.js';
import { PHOTOS_CONFIG } from '../config/photos-config.js';
import type { PhotosConfig } from '../config/photos-config.js';
import type { ListingStatus, Prisma } from '../generated/prisma/client.js';
import { MyListingResponseDto } from '../listings/dto/my-listing-response.dto.js';
import { LISTING_INCLUDE } from '../listings/listing-include.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { FILE_STORAGE } from '../storage/file-storage.js';
import type { FileStorage } from '../storage/file-storage.js';
import { removePhotoFiles } from './photo-files.js';
import { PhotoProcessor } from './photo-processor.js';
import { photoKey, PhotoVariant } from './photo-variant.js';

/** 404 se o anúncio não existe, 403 se não é do usuário. */
function assertOwnedBy<T extends { sellerId: string }>(
  listing: T | null | undefined,
  userId: string,
): asserts listing is T {
  if (!listing) {
    throw new NotFoundException(
      withCode(ErrorCode.LISTING_NOT_FOUND, 'Anúncio não encontrado'),
    );
  }
  if (listing.sellerId !== userId) {
    throw new ForbiddenException(
      withCode(ErrorCode.FORBIDDEN, 'Este anúncio não pertence a você'),
    );
  }
}

function assertNotArchived(status: ListingStatus): void {
  if (status === 'ARCHIVED') {
    throw new ConflictException(
      withCode(
        ErrorCode.INVALID_STATE,
        'Anúncio arquivado não pode ser alterado',
      ),
    );
  }
}

function assertRoomForPhoto(count: number): void {
  if (count >= PHOTOS_PER_LISTING_MAX) {
    throw new ConflictException(
      withCode(
        ErrorCode.PHOTO_LIMIT_REACHED,
        `O anúncio já tem o máximo de ${PHOTOS_PER_LISTING_MAX} fotos`,
      ),
    );
  }
}

function photoNotFound(): NotFoundException {
  return new NotFoundException(
    withCode(ErrorCode.PHOTO_NOT_FOUND, 'Foto não encontrada'),
  );
}

/**
 * Fotos dos anúncios. As três escritas travam a linha do anúncio e só então
 * conferem status, quantidade e conjunto. Nada de imagem nem de disco dentro
 * da transação: os arquivos são gravados antes e apagados depois do commit.
 */
@Injectable()
export class ListingPhotosService {
  private readonly logger = new Logger(ListingPhotosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly processor: PhotoProcessor,
    @Inject(FILE_STORAGE)
    private readonly storage: FileStorage,
    @Inject(PHOTOS_CONFIG)
    private readonly config: PhotosConfig,
  ) {}

  /** A foto entra no fim. */
  async upload(
    listingId: string,
    userId: string,
    input: Buffer,
  ): Promise<MyListingResponseDto> {
    // Antes de processar, para não gastar com um pedido que vai falhar. A
    // decisão que vale é a de dentro da transação, com o anúncio travado.
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
      select: {
        sellerId: true,
        status: true,
        _count: { select: { photos: true } },
      },
    });
    assertOwnedBy(listing, userId);
    assertNotArchived(listing.status);
    assertRoomForPhoto(listing._count.photos);

    const { full, card, width, height } = await this.processor.process(input);
    const id = randomUUID();
    try {
      await this.storage.save(photoKey(id, PhotoVariant.FULL), full);
      await this.storage.save(photoKey(id, PhotoVariant.CARD), card);
      await this.prisma.$transaction(async (tx) => {
        const status = await this.lockOwnListing(tx, listingId, userId);
        assertNotArchived(status);
        const photos = await tx.listingPhoto.findMany({
          where: { listingId },
          select: { id: true, position: true },
        });
        assertRoomForPhoto(photos.length);
        const position =
          photos.reduce((max, photo) => Math.max(max, photo.position), -1) + 1;
        await tx.listingPhoto.create({
          data: { id, listingId, position, width, height },
        });
      });
    } catch (error) {
      await removePhotoFiles(this.storage, [id], this.logger);
      throw error;
    }
    return this.load(listingId);
  }

  /** `photoIds` (sem repetição) precisa ter exatamente as fotos atuais. */
  async reorder(
    listingId: string,
    userId: string,
    photoIds: string[],
  ): Promise<MyListingResponseDto> {
    await this.prisma.$transaction(async (tx) => {
      const status = await this.lockOwnListing(tx, listingId, userId);
      assertNotArchived(status);
      const current = await tx.listingPhoto.findMany({
        where: { listingId },
        select: { id: true },
      });
      const ids = new Set(current.map((photo) => photo.id));
      if (
        photoIds.length !== ids.size ||
        !photoIds.every((id) => ids.has(id))
      ) {
        throw new ConflictException(
          withCode(
            ErrorCode.STATE_CHANGED,
            'As fotos do anúncio mudaram; recarregue e tente novamente',
          ),
        );
      }
      for (const [position, id] of photoIds.entries()) {
        await tx.listingPhoto.update({ where: { id }, data: { position } });
      }
    });
    return this.load(listingId);
  }

  async remove(
    listingId: string,
    userId: string,
    photoId: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const status = await this.lockOwnListing(tx, listingId, userId);
      assertNotArchived(status);
      // O listingId no where impede apagar a foto de outro anúncio.
      const { count } = await tx.listingPhoto.deleteMany({
        where: { id: photoId, listingId },
      });
      if (count === 0) throw photoNotFound();
    });
    await removePhotoFiles(this.storage, [photoId], this.logger);
  }

  /** Arquivo de uma versão, para a rota pública. */
  async read(photoId: string, variant: PhotoVariant): Promise<Buffer> {
    const photo = await this.prisma.listingPhoto.findUnique({
      where: { id: photoId },
      select: { id: true },
    });
    if (!photo) throw photoNotFound();
    const data = await this.storage.read(photoKey(photoId, variant));
    if (!data) {
      this.logger.error(`Foto ${photoId} sem o arquivo ${variant}`);
      throw photoNotFound();
    }
    return data;
  }

  /**
   * Primeiro comando das transações: trava a linha do anúncio contra as outras
   * escritas de foto e as transições de status. NO KEY UPDATE não bloqueia a
   * chave estrangeira de quem só referencia o anúncio.
   */
  private async lockOwnListing(
    tx: Prisma.TransactionClient,
    listingId: string,
    userId: string,
  ): Promise<ListingStatus> {
    const [listing] = await tx.$queryRaw<
      { sellerId: string; status: ListingStatus }[]
    >`SELECT "sellerId", "status"::text AS "status" FROM "Listing" WHERE "id" = ${listingId} FOR NO KEY UPDATE`;
    assertOwnedBy(listing, userId);
    return listing.status;
  }

  private async load(listingId: string): Promise<MyListingResponseDto> {
    const listing = await this.prisma.listing.findUniqueOrThrow({
      where: { id: listingId },
      include: LISTING_INCLUDE,
    });
    return MyListingResponseDto.from(listing, this.config.baseUrl);
  }
}
