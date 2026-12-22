import type { PhotosConfig } from '../config/photos-config.js';
import type { MyListingResponseDto } from '../listings/dto/my-listing-response.dto.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { FileStorage } from '../storage/file-storage.js';
import type { PhotoProcessor } from './photo-processor.js';

/** Esqueleto: a implementação entra no commit seguinte. */
export class ListingPhotosService {
  constructor(
    readonly prisma: PrismaService,
    readonly processor: PhotoProcessor,
    readonly storage: FileStorage,
    readonly config: PhotosConfig,
  ) {}

  upload(
    _listingId: string,
    _userId: string,
    _input: Buffer,
  ): Promise<MyListingResponseDto | undefined> {
    return Promise.resolve(undefined);
  }

  reorder(
    _listingId: string,
    _userId: string,
    _photoIds: string[],
  ): Promise<MyListingResponseDto | undefined> {
    return Promise.resolve(undefined);
  }

  remove(_listingId: string, _userId: string, _photoId: string): Promise<void> {
    return Promise.resolve();
  }
}
