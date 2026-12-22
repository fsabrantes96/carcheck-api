import type { Logger } from '@nestjs/common';
import type { FileStorage } from '../storage/file-storage.js';

/** Esqueleto: a implementação entra no commit seguinte. */
export function removePhotoFiles(
  _storage: FileStorage,
  _photoIds: readonly string[],
  _logger: Pick<Logger, 'error'>,
): Promise<void> {
  return Promise.resolve();
}
