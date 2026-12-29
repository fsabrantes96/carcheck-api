import { randomBytes } from 'node:crypto';
import { PersonalDataCrypto } from './personal-data-crypto.js';

const PHONE = '5515999991234';
const USER = '6b1f9d55-3a5a-4f39-9d57-7b3f7d6a2c11';
const OTHER = '0c0e9c1e-8a2b-4a8e-9f6e-2f5b3f0a7d22';
const CODE = '123456';

const key = randomBytes(32);
const crypto = new PersonalDataCrypto(key);

describe('PersonalDataCrypto: celular', () => {
  it('lê de volta o que criptografou, no formato v1', () => {
    const encrypted = crypto.encryptPhone(PHONE, USER);

    expect(encrypted).toMatch(
      /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
    );
    expect(encrypted).not.toContain(PHONE);
    expect(crypto.decryptPhone(encrypted, USER)).toBe(PHONE);
  });

  it('usa um IV novo a cada vez', () => {
    const first = crypto.encryptPhone(PHONE, USER);
    const second = crypto.encryptPhone(PHONE, USER);

    expect(first).not.toBe(second);
    expect(first.split('.')[1]).not.toBe(second.split('.')[1]);
  });

  it.each([
    ['com o id de outra conta', key, OTHER],
    ['com outra chave', randomBytes(32), USER],
  ])('não lê %s', (_case, masterKey, userId) => {
    const encrypted = crypto.encryptPhone(PHONE, USER);

    expect(() =>
      new PersonalDataCrypto(masterKey).decryptPhone(encrypted, userId),
    ).toThrow('Não foi possível ler o dado pessoal criptografado');
  });

  it('não usa a subchave do CPF para o celular', () => {
    expect(() =>
      crypto.decryptCpf(crypto.encryptPhone(PHONE, USER), USER),
    ).toThrow('Não foi possível ler o dado pessoal criptografado');
    expect(() =>
      crypto.decryptPhone(crypto.encryptCpf(PHONE, USER), USER),
    ).toThrow('Não foi possível ler o dado pessoal criptografado');
  });

  it('calcula o mesmo hash para o mesmo celular, diferente do hash do CPF', () => {
    const hash = crypto.hashPhone(PHONE);

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(crypto.hashPhone(PHONE)).toBe(hash);
    expect(hash).not.toBe(crypto.hashCpf(PHONE));
    expect(new PersonalDataCrypto(randomBytes(32)).hashPhone(PHONE)).not.toBe(
      hash,
    );
  });

  it('calcula um hash do código diferente para cada id', () => {
    const hash = crypto.hashPhoneCode(USER, CODE);

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(crypto.hashPhoneCode(USER, CODE)).toBe(hash);
    expect(crypto.hashPhoneCode(OTHER, CODE)).not.toBe(hash);
    expect(crypto.hashPhoneCode(USER, '123457')).not.toBe(hash);
  });

  it('usa para o código uma subchave que não é a do celular nem a do CPF', () => {
    const hash = crypto.hashPhoneCode(USER, CODE);

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(crypto.hashPhone(`${USER}:${CODE}`));
    expect(hash).not.toBe(crypto.hashCpf(`${USER}:${CODE}`));
  });
});
