import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
} from '@nestjs/common/constants.js';
import { CompleteAccountGuard } from '../auth/complete-account.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { VerifiedEmailGuard } from '../auth/verified-email.guard.js';
import { ListingsController } from './listings.controller.js';

type HandlerName =
  | 'findAll'
  | 'findOne'
  | 'findMine'
  | 'create'
  | 'update'
  | 'remove'
  | 'pause'
  | 'activate'
  | 'markSold';
type Handler = (...args: never[]) => unknown;

function handler(name: HandlerName): Handler {
  return ListingsController.prototype[name] as Handler;
}

describe('ListingsController (guards e status codes)', () => {
  it.each(['findAll', 'findOne'] as const)(
    '%s é público (sem guard)',
    (name) => {
      expect(
        Reflect.getMetadata(GUARDS_METADATA, handler(name)),
      ).toBeUndefined();
    },
  );

  it.each(['findMine', 'update', 'remove'] as const)(
    '%s usa só o JwtAuthGuard',
    (name) => {
      expect(Reflect.getMetadata(GUARDS_METADATA, handler(name))).toEqual([
        JwtAuthGuard,
      ]);
    },
  );

  it('create usa [JwtAuthGuard, VerifiedEmailGuard, CompleteAccountGuard] nessa ordem', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, handler('create'))).toEqual([
      JwtAuthGuard,
      VerifiedEmailGuard,
      CompleteAccountGuard,
    ]);
  });

  it('findOneMine usa só o JwtAuthGuard', () => {
    // Acesso por índice e conferência antes: sem o handler, a falha é de
    // asserção, não um TypeError do Reflect.getMetadata.
    const findOneMine = (
      ListingsController.prototype as unknown as Record<
        string,
        Handler | undefined
      >
    )['findOneMine'];

    expect(findOneMine).toBeInstanceOf(Function);
    expect(Reflect.getMetadata(GUARDS_METADATA, findOneMine!)).toEqual([
      JwtAuthGuard,
    ]);
  });

  it('a classe ListingsController não declara guards', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, ListingsController),
    ).toBeUndefined();
  });

  it('remove responde 204 (HttpCode explícito)', () => {
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler('remove'))).toBe(
      204,
    );
  });

  it.each(['pause', 'activate', 'markSold'] as const)(
    '%s usa só o JwtAuthGuard',
    (name) => {
      expect(Reflect.getMetadata(GUARDS_METADATA, handler(name))).toEqual([
        JwtAuthGuard,
      ]);
    },
  );

  it.each(['pause', 'activate', 'markSold'] as const)(
    '%s responde 200 (HttpCode explícito, não o 201 padrão do POST)',
    (name) => {
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler(name))).toBe(200);
    },
  );
});
