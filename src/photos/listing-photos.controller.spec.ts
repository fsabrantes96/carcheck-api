import { GUARDS_METADATA } from '@nestjs/common/constants.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { ListingPhotosController } from './listing-photos.controller.js';

describe('ListingPhotosController', () => {
  it.each(['upload', 'reorder', 'remove'] as const)(
    '%s usa só o JwtAuthGuard: mexer nas fotos não exige o e-mail confirmado',
    (name) => {
      const handler = Object.getOwnPropertyDescriptor(
        ListingPhotosController.prototype,
        name,
      )?.value as object;

      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
        JwtAuthGuard,
      ]);
    },
  );

  it('a classe não aplica guard a todas as rotas', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, ListingPhotosController),
    ).toBeUndefined();
  });
});
