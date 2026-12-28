import { parsePersonalDataKey } from './personal-data-config.js';

const bytes = (length: number) => Buffer.alloc(length, 0xab).toString('base64');

/** A mensagem do erro que a leitura lançou. */
function errorOf(value: unknown): string {
  try {
    parsePersonalDataKey(value);
  } catch (error) {
    return (error as Error).message;
  }
  return '';
}

describe('PERSONAL_DATA_KEY', () => {
  it('aceita 32 bytes em base64 e devolve a chave', () => {
    expect(parsePersonalDataKey(bytes(32))).toEqual(Buffer.alloc(32, 0xab));
  });

  it.each([
    ['ausente', undefined],
    ['vazia', ''],
  ])('falha quando está %s, dizendo o nome e o formato', (_case, value) => {
    const message = errorOf(value);

    expect(message).toContain('PERSONAL_DATA_KEY');
    expect(message).toContain('32 bytes em base64');
  });

  it.each([
    ['fora do base64', 'isto-nao-e-base64!!'],
    ['com espaço no meio', `${bytes(32).slice(0, 10)} ${bytes(32).slice(10)}`],
    ['sem o preenchimento', bytes(32).replace(/=+$/, '')],
    ['com 31 bytes', bytes(31)],
    ['com 33 bytes', bytes(33)],
  ])('falha quando vem %s, sem mostrar o valor', (_case, value) => {
    const message = errorOf(value);

    expect(message).toContain('PERSONAL_DATA_KEY');
    expect(message).toContain('32 bytes em base64');
    expect(message).not.toContain(value);
  });
});
