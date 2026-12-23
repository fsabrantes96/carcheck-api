import { Global, Module } from '@nestjs/common';
import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parseJwtExpiresInSeconds } from '../auth/jwt-config.js';

/** O cookie de sessão que o login grava e o JwtAuthGuard lê. */
export interface SessionCookieConfig {
  name: string;
  secure: boolean;
  /** A duração do JWT: o cookie não vive mais nem menos que o token. */
  maxAgeSeconds: number;
}

/** Token de injeção: `@Inject(SESSION_COOKIE_CONFIG) cookie: SessionCookieConfig`. */
export const SESSION_COOKIE_CONFIG = Symbol('SESSION_COOKIE_CONFIG');

/** O prefixo __Host- exige Secure: sem ele o navegador descarta o cookie. */
export function sessionCookieName(secure: boolean): string {
  return secure ? '__Host-carcheck_session' : 'carcheck_session';
}

/**
 * `jwtExpiresIn` é o valor cru de JWT_EXPIRES_IN_SECONDS, lido pela mesma
 * função que o JwtModule usa.
 */
export function buildSessionCookieConfig(
  secure: boolean,
  jwtExpiresIn: unknown,
): SessionCookieConfig {
  return {
    name: sessionCookieName(secure),
    secure,
    maxAgeSeconds: parseJwtExpiresInSeconds(jwtExpiresIn),
  };
}

const sessionCookieConfigProvider: Provider = {
  provide: SESSION_COOKIE_CONFIG,
  inject: [ConfigService],
  useFactory: (config: ConfigService): SessionCookieConfig =>
    buildSessionCookieConfig(
      // Já convertida para boolean pelo validateEnv.
      config.getOrThrow<boolean>('COOKIE_SECURE'),
      config.get<unknown>('JWT_EXPIRES_IN_SECONDS'),
    ),
};

@Global()
@Module({
  providers: [sessionCookieConfigProvider],
  exports: [SESSION_COOKIE_CONFIG],
})
export class SessionCookieConfigModule {}
