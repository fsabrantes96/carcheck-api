import type { FileStorage } from './file-storage.js';

/** Esqueleto: a implementação entra no commit seguinte. */
export class DiskFileStorage implements FileStorage {
  constructor(readonly dir: string) {}

  save(_key: string, _data: Buffer): Promise<void> {
    return Promise.resolve();
  }

  read(_key: string): Promise<Buffer | null> {
    return Promise.resolve(null);
  }

  delete(_key: string): Promise<void> {
    return Promise.resolve();
  }
}
