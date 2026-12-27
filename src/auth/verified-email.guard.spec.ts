import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { rejectionCode } from '../../test/support/error-code.js';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { JwtPayload } from './types/jwt-payload.js';
import { VerifiedEmailGuard } from './verified-email.guard.js';

const usuario: JwtPayload = { sub: 'user-1', email: 'maria@x.com' };

function contexto(user?: JwtPayload): ExecutionContext {
  const request = { user };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('VerifiedEmailGuard', () => {
  let prisma: { user: { findUnique: ReturnType<typeof vi.fn> } };
  let guard: VerifiedEmailGuard;

  beforeEach(() => {
    prisma = { user: { findUnique: vi.fn() } };
    guard = new VerifiedEmailGuard(prisma as unknown as PrismaService);
  });

  it('libera a conta com o e-mail confirmado', async () => {
    prisma.user.findUnique.mockResolvedValue({
      emailVerifiedAt: new Date('2030-01-01T00:00:00.000Z'),
    });

    await expect(guard.canActivate(contexto(usuario))).resolves.toBe(true);
  });

  it('lê no banco só o emailVerifiedAt da conta logada', async () => {
    prisma.user.findUnique.mockResolvedValue({ emailVerifiedAt: new Date() });

    await guard.canActivate(contexto(usuario));

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      select: { emailVerifiedAt: true },
    });
  });

  it('consulta o banco a cada requisição: a confirmação vale na hora', async () => {
    prisma.user.findUnique
      .mockResolvedValueOnce({ emailVerifiedAt: null })
      .mockResolvedValueOnce({ emailVerifiedAt: new Date() });

    await expect(guard.canActivate(contexto(usuario))).rejects.toThrow(
      ForbiddenException,
    );
    await expect(guard.canActivate(contexto(usuario))).resolves.toBe(true);
  });

  it('lança 403 "Confirme o seu e-mail para continuar." sem a confirmação', async () => {
    prisma.user.findUnique.mockResolvedValue({ emailVerifiedAt: null });

    await expect(guard.canActivate(contexto(usuario))).rejects.toThrow(
      new ForbiddenException(
        withCode(
          ErrorCode.EMAIL_NOT_VERIFIED,
          'Confirme o seu e-mail para continuar.',
        ),
      ),
    );
  });

  it('o 403 sai com o code EMAIL_NOT_VERIFIED', async () => {
    prisma.user.findUnique.mockResolvedValue({ emailVerifiedAt: null });

    const promise = guard.canActivate(contexto(usuario));

    await expect(rejectionCode(promise)).resolves.toBe('EMAIL_NOT_VERIFIED');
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
