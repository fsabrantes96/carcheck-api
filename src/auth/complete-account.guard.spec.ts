import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { rejectionCode } from '../../test/support/error-code.js';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CompleteAccountGuard } from './complete-account.guard.js';
import type { JwtPayload } from './types/jwt-payload.js';

const usuario: JwtPayload = { sub: 'user-1', email: 'maria@x.com' };
const row = { userId: 'user-1' };
const completa = { personalData: row, phone: row };

function contexto(user?: JwtPayload): ExecutionContext {
  const request = { user };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('CompleteAccountGuard', () => {
  let prisma: { user: { findUnique: ReturnType<typeof vi.fn> } };
  let guard: CompleteAccountGuard;

  beforeEach(() => {
    prisma = { user: { findUnique: vi.fn() } };
    guard = new CompleteAccountGuard(prisma as unknown as PrismaService);
  });

  it('libera a conta completa', async () => {
    prisma.user.findUnique.mockResolvedValue(completa);

    await expect(guard.canActivate(contexto(usuario))).resolves.toBe(true);
  });

  it('lê no banco só o userId das duas linhas, sem CPF, celular, hash nem data de nascimento', async () => {
    prisma.user.findUnique.mockResolvedValue(completa);

    await guard.canActivate(contexto(usuario));

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      select: {
        personalData: { select: { userId: true } },
        phone: { select: { userId: true } },
      },
    });
  });

  it('consulta o banco a cada requisição: completar os dados vale na hora', async () => {
    prisma.user.findUnique
      .mockResolvedValueOnce({ personalData: null, phone: null })
      .mockResolvedValueOnce(completa);

    await expect(guard.canActivate(contexto(usuario))).rejects.toThrow(
      ForbiddenException,
    );
    await expect(guard.canActivate(contexto(usuario))).resolves.toBe(true);
  });

  it.each([
    ['sem nada', { personalData: null, phone: null }],
    ['só com PersonalData', { personalData: row, phone: null }],
    ['só com AccountPhone', { personalData: null, phone: row }],
  ])(
    'lança 403 "Complete os seus dados para continuar." %s',
    async (_case, user) => {
      prisma.user.findUnique.mockResolvedValue(user);

      await expect(guard.canActivate(contexto(usuario))).rejects.toThrow(
        new ForbiddenException(
          withCode(
            ErrorCode.ACCOUNT_INCOMPLETE,
            'Complete os seus dados para continuar.',
          ),
        ),
      );
    },
  );

  it('o 403 sai com o code ACCOUNT_INCOMPLETE', async () => {
    prisma.user.findUnique.mockResolvedValue({
      personalData: null,
      phone: null,
    });

    const promise = guard.canActivate(contexto(usuario));

    await expect(rejectionCode(promise)).resolves.toBe('ACCOUNT_INCOMPLETE');
  });

  it('lança 401 "Token inválido ou expirado" quando a conta não existe mais', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(guard.canActivate(contexto(usuario))).rejects.toThrow(
      new UnauthorizedException('Token inválido ou expirado'),
    );
  });

  it('lança 401 sem consultar o banco quando usado sem o JwtAuthGuard', async () => {
    await expect(guard.canActivate(contexto())).rejects.toThrow(
      new UnauthorizedException('Token inválido ou expirado'),
    );
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('repassa a falha do banco, sem virar 401 nem 403', async () => {
    const failure = new Error('banco fora do ar');
    prisma.user.findUnique.mockRejectedValue(failure);

    await expect(guard.canActivate(contexto(usuario))).rejects.toBe(failure);
  });
});
