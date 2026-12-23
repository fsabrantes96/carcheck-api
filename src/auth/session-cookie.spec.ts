import { readCookie, sessionCookieOptions } from './session-cookie.js';

const NAME = 'carcheck_session';

describe('readCookie', () => {
  it.each([
    ['o único cookie', 'carcheck_session=abc', 'abc'],
    ['um entre vários', 'a=1; carcheck_session=abc; b=2', 'abc'],
    ['com espaços em volta', ' a=1 ;  carcheck_session = abc ; b=2', 'abc'],
    ['sem espaço depois do ";"', 'a=1;carcheck_session=abc', 'abc'],
    ['um valor com "="', 'carcheck_session=ab=c==', 'ab=c=='],
    [
      'o primeiro, com o nome repetido',
      'carcheck_session=primeiro; carcheck_session=segundo',
      'primeiro',
    ],
    ['um "%" solto, sem decodificar', 'carcheck_session=%E0%A4%A', '%E0%A4%A'],
  ])('lê %s', (_caso, header, expected) => {
    expect(readCookie(header, NAME)).toBe(expected);
  });

  it.each([
    ['o header ausente', undefined],
    ['o header vazio', ''],
    ['o valor vazio', 'carcheck_session='],
    [
      'o primeiro valor vazio, mesmo com um segundo preenchido',
      'carcheck_session=; carcheck_session=segundo',
    ],
    [
      'um nome que só contém o nome procurado',
      'xcarcheck_session=1; carcheck_session_old=2; __Host-carcheck_session=3',
    ],
    ['um nome que é só parte do procurado', 'carcheck=1; session=2'],
    ['um par sem "="', 'carcheck_session'],
    ['só separadores', ';;; ; =;'],
    ['um valor sem nome', '=abc'],
  ])('devolve undefined para %s', (_caso, header) => {
    expect(readCookie(header, NAME)).toBeUndefined();
  });
});

describe('sessionCookieOptions', () => {
  it.each([true, false])(
    'é HttpOnly, SameSite=Strict, Path=/ e sem Domain, com secure=%s',
    (secure) => {
      expect(
        sessionCookieOptions({ name: NAME, secure, maxAgeSeconds: 900 }),
      ).toEqual({ httpOnly: true, sameSite: 'strict', path: '/', secure });
    },
  );
});
