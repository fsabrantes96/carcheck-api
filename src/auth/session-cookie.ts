import type { CookieOptions } from 'express';
import type { SessionCookieConfig } from '../config/session-cookie-config.js';

/**
 * Valor do cookie `name` no header Cookie; o primeiro, se o nome se repete.
 * Ausente ou vazio → undefined. Não decodifica (o JWT não precisa, e
 * decodeURIComponent lançaria num "%" solto): nenhuma entrada faz lançar.
 */
export function readCookie(
  header: string | undefined,
  name: string,
): string | undefined {
  for (const pair of header?.split(';') ?? []) {
    const separator = pair.indexOf('=');
    if (separator === -1 || pair.slice(0, separator).trim() !== name) continue;
    return pair.slice(separator + 1).trim() || undefined;
  }
  return undefined;
}

/**
 * Atributos do cookie de sessão, os mesmos para gravar (login) e para apagar
 * (logout). Sem Domain: o cookie vale só para o host que o gravou.
 */
export function sessionCookieOptions(
  config: SessionCookieConfig,
): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    secure: config.secure,
  };
}
