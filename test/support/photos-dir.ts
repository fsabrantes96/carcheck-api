import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Pasta temporária das fotos dos e2e. O vitest.config.e2e.ts e o global setup
 * rodam no mesmo processo, então o pid dá o mesmo caminho aos dois; o
 * global setup apaga a pasta no fim.
 */
export function e2ePhotosDir(): string {
  return join(tmpdir(), `carcheck-e2e-photos-${process.pid}`);
}

/** Base das URLs nos e2e: prova que ela vem de PHOTOS_BASE_URL. */
export const E2E_PHOTOS_BASE_URL = 'http://fotos.teste/photos';
