import { UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import type { SessionCookieConfig } from '../config/session-cookie-config.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import type { AuthenticatedRequest, JwtPayload } from './types/jwt-payload.js';

function criarRequest(authorization?: string): AuthenticatedRequest {
  return {
    headers: authorization === undefined ? {} : { authorization },
  } as AuthenticatedRequest;
}

function criarContexto(request: AuthenticatedRequest): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

const payload: JwtPayload = { sub: 'user-1', email: 'maria@x.com' };

const sessionCookie: SessionCookieConfig = {
  name: '__Host-carcheck_session',
  secure: true,
  maxAgeSeconds: 3600,
};

function criarRequestComCookie(
  cookie: string,
  authorization?: string,
): AuthenticatedRequest {
  const request = criarRequest(authorization);
  request.headers.cookie = cookie;
  return request;
}

describe('JwtAuthGuard', () => {
  let jwt: { verifyAsync: ReturnType<typeof vi.fn> };
  let prisma: { user: { findUnique: ReturnType<typeof vi.fn> } };
  let guard: JwtAuthGuard;

  beforeEach(() => {
    jwt = { verifyAsync: vi.fn() };
    // Por padrão, a conta do token existe e nunca trocou a senha.
    prisma = {
      user: { findUnique: vi.fn().mockResolvedValue({ sessionVersion: 0 }) },
    };
    guard = new JwtAuthGuard(
      jwt as unknown as JwtService,
      sessionCookie,
      prisma as unknown as PrismaService,
    );
  });

  it('lança 401 "Token não informado" sem chamar verifyAsync quando não há header Authorization', async () => {
    const promise = guard.canActivate(criarContexto(criarRequest()));

    await expect(promise).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(promise).rejects.toThrow('Token não informado');
    expect(jwt.verifyAsync).not.toHaveBeenCalled();
  });

  it('lança 401 "Token não informado" sem chamar verifyAsync quando o esquema não é Bearer', async () => {
    const promise = guard.canActivate(criarContexto(criarRequest('Basic x')));

    await expect(promise).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(promise).rejects.toThrow('Token não informado');
    expect(jwt.verifyAsync).not.toHaveBeenCalled();
  });

  it('lança 401 "Token inválido ou expirado" quando verifyAsync rejeita', async () => {
    jwt.verifyAsync.mockRejectedValue(new Error('jwt expired'));

    const promise = guard.canActivate(
      criarContexto(criarRequest('Bearer token-ruim')),
    );

    await expect(promise).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(promise).rejects.toThrow('Token inválido ou expirado');
  });

  it('não preenche request.user quando o token é inválido', async () => {
    jwt.verifyAsync.mockRejectedValue(new Error('invalid signature'));
    const request = criarRequest('Bearer token-ruim');

    await expect(guard.canActivate(criarContexto(request))).rejects.toThrow(
      UnauthorizedException,
    );
    expect(request.user).toBeUndefined();
  });

  it('verifica o token que vem depois de "Bearer "', async () => {
    jwt.verifyAsync.mockResolvedValue(payload);

    await guard.canActivate(criarContexto(criarRequest('Bearer token-bom')));

    expect(jwt.verifyAsync).toHaveBeenCalledWith('token-bom');
  });

  it('retorna true e preenche request.user com o payload quando o token é válido', async () => {
    jwt.verifyAsync.mockResolvedValue(payload);
    const request = criarRequest('Bearer token-bom');

    await expect(guard.canActivate(criarContexto(request))).resolves.toBe(true);
    expect(request.user).toEqual(payload);
  });

  describe('versão da sessão (troca de senha)', () => {
    const autenticar = (request = criarRequest('Bearer token-bom')) =>
      guard.canActivate(criarContexto(request));
    const conta = (sessionVersion: number) =>
      prisma.user.findUnique.mockResolvedValue({ sessionVersion });

    it('lê só o sessionVersion da conta do token', async () => {
      jwt.verifyAsync.mockResolvedValue(payload);

      await autenticar();

      expect(prisma.user.findUnique.mock.calls).toEqual([
        [{ where: { id: 'user-1' }, select: { sessionVersion: true } }],
      ]);
    });

    it('aceita o token com o mesmo número da conta', async () => {
      jwt.verifyAsync.mockResolvedValue({ ...payload, ver: 2 });
      conta(2);

      await expect(autenticar()).resolves.toBe(true);
    });

    it.each([
      ['com um número menor que o da conta', { ...payload, ver: 1 }, 2],
      ['com um número maior que o da conta', { ...payload, ver: 3 }, 2],
      ['sem ver, numa conta que já trocou a senha', payload, 1],
    ])(
      'lança o 401 de token inválido, sem preencher request.user, com o token %s',
      async (_case, claims, sessionVersion) => {
        jwt.verifyAsync.mockResolvedValue(claims);
        conta(sessionVersion);
        const request = criarRequest('Bearer token-bom');

        const promise = autenticar(request);

        await expect(promise).rejects.toBeInstanceOf(UnauthorizedException);
        await expect(promise).rejects.toThrow('Token inválido ou expirado');
        expect(request.user).toBeUndefined();
      },
    );

    it('aceita o token sem ver numa conta que nunca trocou a senha', async () => {
      jwt.verifyAsync.mockResolvedValue(payload);
      conta(0);

      await expect(autenticar()).resolves.toBe(true);
    });

    it('lança o 401 de token inválido quando a conta não existe', async () => {
      jwt.verifyAsync.mockResolvedValue(payload);
      prisma.user.findUnique.mockResolvedValue(null);
      const request = criarRequest('Bearer token-bom');

      const promise = autenticar(request);

      await expect(promise).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(promise).rejects.toThrow('Token inválido ou expirado');
      expect(request.user).toBeUndefined();
    });

    it('deixa o erro do banco subir, sem virar 401', async () => {
      const error = new Error('banco fora');
      jwt.verifyAsync.mockResolvedValue(payload);
      prisma.user.findUnique.mockRejectedValue(error);

      await expect(autenticar()).rejects.toBe(error);
    });

    it('não consulta o banco quando a assinatura não vale', async () => {
      jwt.verifyAsync.mockRejectedValue(new Error('invalid signature'));

      await expect(autenticar()).rejects.toBeInstanceOf(UnauthorizedException);

      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('cookie de sessão', () => {
    it('sem o header Authorization, verifica o token do cookie e preenche request.user', async () => {
      jwt.verifyAsync.mockResolvedValue(payload);
      const request = criarRequestComCookie(
        'a=1; __Host-carcheck_session=do-cookie',
      );

      await expect(guard.canActivate(criarContexto(request))).resolves.toBe(
        true,
      );
      expect(jwt.verifyAsync).toHaveBeenCalledWith('do-cookie');
      expect(request.user).toEqual(payload);
    });

    it('com o header Authorization válido, ignora o cookie', async () => {
      jwt.verifyAsync.mockResolvedValue(payload);

      await guard.canActivate(
        criarContexto(
          criarRequestComCookie(
            '__Host-carcheck_session=do-cookie',
            'Bearer do-header',
          ),
        ),
      );

      expect(jwt.verifyAsync.mock.calls).toEqual([['do-header']]);
    });

    it('um Bearer inválido dá 401 sem cair para o cookie válido', async () => {
      jwt.verifyAsync.mockImplementation((token: string) =>
        token === 'do-cookie'
          ? Promise.resolve(payload)
          : Promise.reject(new Error('invalid signature')),
      );

      const promise = guard.canActivate(
        criarContexto(
          criarRequestComCookie(
            '__Host-carcheck_session=do-cookie',
            'Bearer ruim',
          ),
        ),
      );

      await expect(promise).rejects.toThrow('Token inválido ou expirado');
      expect(jwt.verifyAsync.mock.calls).toEqual([['ruim']]);
    });

    it.each(['Basic x', 'Bearer', ''])(
      'o header Authorization %j dá "Token não informado", sem cair para o cookie',
      async (authorization) => {
        jwt.verifyAsync.mockResolvedValue(payload);

        const promise = guard.canActivate(
          criarContexto(
            criarRequestComCookie(
              '__Host-carcheck_session=do-cookie',
              authorization,
            ),
          ),
        );

        await expect(promise).rejects.toThrow('Token não informado');
        expect(jwt.verifyAsync).not.toHaveBeenCalled();
      },
    );

    it('cookie inválido dá 401 "Token inválido ou expirado"', async () => {
      jwt.verifyAsync.mockRejectedValue(new Error('jwt expired'));

      const promise = guard.canActivate(
        criarContexto(criarRequestComCookie('__Host-carcheck_session=ruim')),
      );

      await expect(promise).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(promise).rejects.toThrow('Token inválido ou expirado');
    });

    it.each([
      'carcheck_session=outro-nome',
      '__Host-carcheck_session=',
      'qualquer=1',
    ])(
      'o header Cookie %j, sem token na configuração atual, dá "Token não informado"',
      async (cookie) => {
        jwt.verifyAsync.mockResolvedValue(payload);

        const promise = guard.canActivate(
          criarContexto(criarRequestComCookie(cookie)),
        );

        await expect(promise).rejects.toThrow('Token não informado');
        expect(jwt.verifyAsync).not.toHaveBeenCalled();
      },
    );
  });
});
