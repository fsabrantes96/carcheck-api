import type { Logger } from '@nestjs/common';
import type { FileStorage } from '../storage/file-storage.js';
import { PHOTO_VARIANTS, photoKey } from './photo-variant.js';

/**
 * Apaga as versões das fotos. Nunca rejeita: é chamada depois do banco, e uma
 * falha no disco só deixa arquivo órfão, registrado no log com o id da foto.
 */
export async function removePhotoFiles(
  storage: FileStorage,
  photoIds: readonly string[],
  logger: Pick<Logger, 'error'>,
): Promise<void> {
  await Promise.all(
    photoIds.flatMap((photoId) =>
      PHOTO_VARIANTS.map(async (variant) => {
        try {
          await storage.delete(photoKey(photoId, variant));
        } catch (error) {
          logger.error(
            `Falha ao apagar o arquivo ${variant} da foto ${photoId}: ${String(error)}`,
          );
        }
      }),
    ),
  );
}
