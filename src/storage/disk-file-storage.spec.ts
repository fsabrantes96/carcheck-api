import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DiskFileStorage } from './disk-file-storage.js';

const KEY = '3f0c1f7e-0d0a-4a57-9a53-0d2a3c7b9a11-card.webp';

describe('DiskFileStorage', () => {
  let root: string;
  let dir: string;
  let storage: DiskFileStorage;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'carcheck-storage-'));
    dir = join(root, 'uploads');
    storage = new DiskFileStorage(dir);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('grava criando a pasta e lê o mesmo conteúdo', async () => {
    await storage.save(KEY, Buffer.from('conteúdo'));

    expect(await storage.read(KEY)).toEqual(Buffer.from('conteúdo'));
  });

  it('devolve null ao ler um arquivo que não existe', async () => {
    expect(await storage.read(KEY)).toBeNull();
  });

  it('apaga o arquivo gravado', async () => {
    await storage.save(KEY, Buffer.from('x'));
    expect(existsSync(join(dir, KEY))).toBe(true);

    await storage.delete(KEY);

    expect(existsSync(join(dir, KEY))).toBe(false);
  });

  it('não falha ao apagar um arquivo que não existe', async () => {
    await expect(storage.delete(KEY)).resolves.toBeUndefined();
  });

  it('recusa uma chave que sai da pasta, sem tocar no arquivo de fora', async () => {
    const outside = join(root, 'fora.webp');
    writeFileSync(outside, 'intacto');

    for (const operation of [
      () => storage.save('../fora.webp', Buffer.from('x')),
      () => storage.read('../fora.webp'),
      () => storage.delete('../fora.webp'),
    ]) {
      await expect(operation()).rejects.toThrow('Chave de arquivo inválida');
    }
    expect(existsSync(outside)).toBe(true);
  });
});
