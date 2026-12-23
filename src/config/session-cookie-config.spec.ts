import {
  buildSessionCookieConfig,
  sessionCookieName,
} from './session-cookie-config.js';

describe('sessionCookieName', () => {
  it('usa o prefixo __Host- quando o cookie é Secure', () => {
    expect(sessionCookieName(true)).toBe('__Host-carcheck_session');
  });

  it('não usa o prefixo sem Secure, porque o __Host- exige Secure', () => {
    expect(sessionCookieName(false)).toBe('carcheck_session');
  });
});

describe('buildSessionCookieConfig', () => {
  it('com JWT_EXPIRES_IN_SECONDS ausente, dura o padrão do JWT (3600)', () => {
    expect(buildSessionCookieConfig(true, undefined)).toEqual({
      name: '__Host-carcheck_session',
      secure: true,
      maxAgeSeconds: 3600,
    });
  });

  it('usa a mesma duração configurada para o JWT', () => {
    expect(buildSessionCookieConfig(false, '900')).toEqual({
      name: 'carcheck_session',
      secure: false,
      maxAgeSeconds: 900,
    });
  });

  it('recusa a duração inválida com a mesma mensagem do JwtModule', () => {
    expect(() => buildSessionCookieConfig(true, '60s')).toThrow(
      'JWT_EXPIRES_IN_SECONDS inválido: "60s".',
    );
  });
});
