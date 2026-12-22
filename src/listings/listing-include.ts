import type { Prisma } from '../generated/prisma/client.js';

/** O que toda resposta de anúncio lê. As fotos vêm na ordem de exibição. */
export const LISTING_INCLUDE = {
  seller: true,
  vehicle: true,
  photos: { orderBy: [{ position: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.ListingInclude;
