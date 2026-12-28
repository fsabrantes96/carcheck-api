import { createHmac } from 'node:crypto';
import { PersonalDataCrypto } from './personal-data-crypto.js';

const KEY = Buffer.alloc(32, 1);
const OTHER_KEY = Buffer.alloc(32, 2);
/** CPFs fictícios, com os dígitos verificadores certos. */
const CPF = '52998224725';
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '22222222-2222-4222-8222-222222222222';
const READ_ERROR = 'Não foi possível ler o dado pessoal criptografado';

/** v1.<iv de 12 bytes>.<tag de 16 bytes>.<11 bytes>, em base64url. */
const FORMAT = /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{15}$/;

describe('PersonalDataCrypto', () => {
  const crypto = new PersonalDataCrypto(KEY);

  it('criptografa no formato v1 e devolve o CPF na leitura', () => {
    const encrypted = crypto.encryptCpf(CPF, USER);

    expect(encrypted).toMatch(FORMAT);
    expect(encrypted).not.toContain(CPF);
    expect(crypto.decryptCpf(encrypted, USER)).toBe(CPF);
  });

  it('gera textos cifrados diferentes para o mesmo CPF (IV aleatório)', () => {
    const first = crypto.encryptCpf(CPF, USER);
    const second = crypto.encryptCpf(CPF, USER);

    expect(second).not.toBe(first);
    expect(second.split('.')[1]).not.toBe(first.split('.')[1]);
  });

  it('dá o mesmo hash para o mesmo CPF, em hexadecimal', () => {
    const hash = crypto.hashCpf(CPF);

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(new PersonalDataCrypto(KEY).hashCpf(CPF)).toBe(hash);
    expect(crypto.hashCpf('11144477735')).not.toBe(hash);
  });

  it('dá outro hash com outra chave', () => {
    expect(new PersonalDataCrypto(OTHER_KEY).hashCpf(CPF)).not.toBe(
      crypto.hashCpf(CPF),
    );
  });

  it('não usa a chave mestra direto no hash', () => {
    const direct = createHmac('sha256', KEY).update(CPF).digest('hex');

    expect(crypto.hashCpf(CPF)).toMatch(/^[0-9a-f]{64}$/);
    expect(crypto.hashCpf(CPF)).not.toBe(direct);
  });

  /** Troca o primeiro caractere de uma das partes por outro. */
  function tamper(encrypted: string, part: number): string {
    const parts = encrypted.split('.');
    const value = parts[part] ?? '';
    parts[part] = (value.startsWith('A') ? 'B' : 'A') + value.slice(1);
    return parts.join('.');
  }

  /** O erro da leitura não pode levar nem o CPF nem o texto cifrado. */
  function expectUnreadable(read: () => string, encrypted: string): void {
    let error: Error | undefined;
    try {
      read();
    } catch (caught) {
      error = caught as Error;
    }
    expect(error?.message).toBe(READ_ERROR);
    expect(error?.cause).toBeUndefined();
    expect(String(error?.stack)).not.toContain(CPF);
    expect(String(error?.stack)).not.toContain(encrypted.split('.')[3]);
  }

  it.each([
    ['o IV', 1],
    ['a tag', 2],
    ['o texto cifrado', 3],
  ])('recusa o valor com %s adulterado', (_case, part) => {
    const encrypted = crypto.encryptCpf(CPF, USER);
    const changed = tamper(encrypted, part);

    expectUnreadable(() => crypto.decryptCpf(changed, USER), encrypted);
  });

  it.each([
    ['de outra versão', (value: string) => value.replace(/^v1/, 'v2')],
    [
      'sem uma parte',
      (value: string) => value.split('.').slice(0, 3).join('.'),
    ],
    ['com uma parte a mais', (value: string) => `${value}.AAAA`],
    [
      'com a tag encurtada',
      (value: string) => {
        const parts = value.split('.');
        parts[2] = (parts[2] ?? '').slice(0, 6);
        return parts.join('.');
      },
    ],
  ])('recusa o valor %s', (_case, change) => {
    const encrypted = crypto.encryptCpf(CPF, USER);

    expectUnreadable(
      () => crypto.decryptCpf(change(encrypted), USER),
      encrypted,
    );
  });

  it('recusa o valor lido como de outro usuário', () => {
    const encrypted = crypto.encryptCpf(CPF, USER);

    expectUnreadable(() => crypto.decryptCpf(encrypted, OTHER_USER), encrypted);
  });

  it('recusa o valor gravado com outra chave', () => {
    const encrypted = crypto.encryptCpf(CPF, USER);

    expectUnreadable(
      () => new PersonalDataCrypto(OTHER_KEY).decryptCpf(encrypted, USER),
      encrypted,
    );
  });
});
