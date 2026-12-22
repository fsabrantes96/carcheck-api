import { removePhotoFiles } from './photo-files.js';

describe('removePhotoFiles', () => {
  it('não rejeita quando o disco falha: registra o id da foto e apaga os demais', async () => {
    const storage = {
      save: vi.fn(),
      read: vi.fn(),
      delete: vi.fn((key: string) =>
        key === 'a-card.webp'
          ? Promise.reject(new Error('disco'))
          : Promise.resolve(),
      ),
    };
    const logger = { error: vi.fn() };

    await expect(
      removePhotoFiles(storage, ['a', 'b'], logger),
    ).resolves.toBeUndefined();

    expect(storage.delete.mock.calls.map(([key]) => key).sort()).toEqual([
      'a-card.webp',
      'a-full.webp',
      'b-card.webp',
      'b-full.webp',
    ]);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0]?.[0]).toContain('foto a');
  });
});
