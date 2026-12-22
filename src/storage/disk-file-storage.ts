import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileStorage } from './file-storage.js';

/** Só nome de arquivo: sem separador de pasta e sem "..". */
const KEY_PATTERN = /^[A-Za-z0-9_-]+\.[a-z0-9]+$/;

/** Arquivos numa pasta do disco local, criada na primeira gravação. */
export class DiskFileStorage implements FileStorage {
  constructor(private readonly dir: string) {}

  async save(key: string, data: Buffer): Promise<void> {
    const path = this.pathOf(key);
    await mkdir(this.dir, { recursive: true });
    await writeFile(path, data);
  }

  async read(key: string): Promise<Buffer | null> {
    const path = this.pathOf(key);
    try {
      return await readFile(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathOf(key), { force: true });
  }

  private pathOf(key: string): string {
    if (!KEY_PATTERN.test(key)) throw new Error('Chave de arquivo inválida');
    return join(this.dir, key);
  }
}
