import { ForbiddenException, HttpStatus } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { rejectCrossSiteRequest } from './cross-site-request.middleware.js';

function run(method: string, site?: string) {
  const res = { status: vi.fn(), json: vi.fn(), send: vi.fn(), end: vi.fn() };
  const next = vi.fn();
  rejectCrossSiteRequest(
    {
      method,
      headers: site === undefined ? {} : { 'sec-fetch-site': site },
    } as unknown as Request,
    res as unknown as Response,
    next as NextFunction,
  );
  return { res, next };
}

const REJECTED = ['cross-site', 'same-site', 'desconhecido', '', 'SAME-ORIGIN'];

describe('rejectCrossSiteRequest', () => {
  describe.each(['POST', 'PUT', 'PATCH', 'DELETE', 'PROPFIND'])(
    '%s',
    (method) => {
      it.each([undefined, 'same-origin', 'none'])(
        'passa com Sec-Fetch-Site %j',
        (site) => {
          expect(run(method, site).next.mock.calls).toEqual([[]]);
        },
      );

      it.each(REJECTED)('recusa Sec-Fetch-Site %j com 403', (site) => {
        const { next } = run(method, site);

        expect(next).toHaveBeenCalledTimes(1);
        expect(next.mock.calls[0][0]).toBeInstanceOf(ForbiddenException);
      });
    },
  );

  it.each(['GET', 'HEAD', 'OPTIONS'])('%s passa mesmo cross-site', (method) => {
    expect(run(method, 'cross-site').next.mock.calls).toEqual([[]]);
  });

  it('passa o 403 com o code FORBIDDEN e a mensagem em pt-BR', () => {
    const error = run('POST', 'cross-site').next.mock
      .calls[0][0] as ForbiddenException;

    expect(error.getStatus()).toBe(HttpStatus.FORBIDDEN);
    expect(error.getResponse()).toEqual({
      code: 'FORBIDDEN',
      message: 'Requisição de outro site não permitida',
    });
  });

  it('não responde sozinho: só chama next', () => {
    const { res, next } = run('POST', 'cross-site');

    expect(next).toHaveBeenCalledTimes(1);
    for (const fn of Object.values(res)) expect(fn).not.toHaveBeenCalled();
  });
});
