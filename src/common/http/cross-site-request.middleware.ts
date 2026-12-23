import { ForbiddenException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ErrorCode, withCode } from '../errors/error-code.js';
import { CROSS_SITE_REQUEST_MESSAGE } from './http-error-messages.js';

/** Métodos que não alteram nada. */
const SAFE_METHODS: readonly string[] = ['GET', 'HEAD', 'OPTIONS'];

/** Valores de Sec-Fetch-Site que passam: a própria origem ou o usuário direto. */
const ALLOWED_SITES: readonly unknown[] = ['same-origin', 'none'];

/**
 * Recusa com 403 uma requisição que altera algo vinda de outro site, com ou
 * sem autenticação (assim um formulário alheio também não faz login nem
 * logout). O navegador manda o Sec-Fetch-Site e a página não consegue
 * forjá-lo. Ausente passa porque clientes que não são navegador não mandam o
 * header. O SameSite=Strict protege o envio do cookie de sessão, não a
 * gravação dele num login: num navegador que não mande o header, um
 * formulário de outro site ainda consegue fazer login (risco 96).
 *
 * Como o rejectUnsupportedContentType, não responde sozinho: passa o erro
 * adiante, e o AllExceptionsFilter responde no formato global.
 */
export function rejectCrossSiteRequest(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const site = req.headers['sec-fetch-site'];
  if (
    SAFE_METHODS.includes(req.method) ||
    site === undefined ||
    ALLOWED_SITES.includes(site)
  ) {
    next();
    return;
  }
  next(
    new ForbiddenException(
      withCode(ErrorCode.FORBIDDEN, CROSS_SITE_REQUEST_MESSAGE),
    ),
  );
}
