import { generateLinkToken, hashLinkToken } from './link-token.js';

describe('código do link', () => {
  it('tem 32 bytes em base64url', () => {
    const token = generateLinkToken();

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
  });

  it('não se repete', () => {
    const tokens = Array.from({ length: 50 }, generateLinkToken);

    expect(new Set(tokens).size).toBe(50);
  });

  it('o que se guarda é o SHA-256 do código, em hexadecimal', () => {
    expect(hashLinkToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
