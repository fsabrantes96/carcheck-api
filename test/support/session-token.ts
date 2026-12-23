import type request from 'supertest';

/** O nome do cookie de sessão com COOKIE_SECURE=true e com false. */
const SESSION_COOKIE_NAMES = ['__Host-carcheck_session', 'carcheck_session'];

/**
 * O JWT que o login gravou no cookie de sessão. A mensagem de falha não leva
 * o valor de nenhum cookie, para um token não ir parar na saída dos testes.
 */
export function sessionTokenFrom(res: request.Response): string {
  const lines =
    (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  for (const line of lines) {
    const [pair] = line.split(';', 1);
    const separator = pair.indexOf('=');
    const name = pair.slice(0, separator);
    const value = pair.slice(separator + 1);
    if (SESSION_COOKIE_NAMES.includes(name) && value) return value;
  }
  throw new Error(
    `A resposta (${res.status}) não mandou o cookie de sessão: esperado um Set-Cookie ${SESSION_COOKIE_NAMES.join(' ou ')} com o token`,
  );
}
