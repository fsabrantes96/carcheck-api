import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Pasta temporária das fotos dos e2e. Só para o vitest.config.e2e.ts e o global
 * setup, que rodam no mesmo processo (mesmo pid); o global setup apaga a pasta
 * no fim. Os testes rodam em outro processo e leem process.env.PHOTOS_DIR.
 */
export function e2ePhotosDir(): string {
  return join(tmpdir(), `carcheck-e2e-photos-${process.pid}`);
}

/** Base das URLs nos e2e: prova que ela vem de PHOTOS_BASE_URL. */
export const E2E_PHOTOS_BASE_URL = 'http://fotos.teste/photos';
