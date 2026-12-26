/** O que o pedido e o uso dos links da conta têm em comum. */
import { BadRequestException } from '@nestjs/common';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import type { AccountLinkKind, Prisma } from '../generated/prisma/client.js';
import {
  LINK_REQUEST_DAILY_MAX,
  LINK_REQUEST_INTERVAL_MS,
  LINK_REQUEST_WINDOW_MS,
} from './account-links.constants.js';

export const invalidLink = () =>
  new BadRequestException(
    withCode(ErrorCode.LINK_INVALID, 'Este link não vale mais. Peça um novo.'),
  );

/**
 * Trava a linha do usuário até o fim da transação. É a primeira instrução de
 * toda transação dos links, na mesma ordem, para duas não se travarem em
 * ciclo. FOR NO KEY UPDATE conflita consigo mesmo sem bloquear as checagens
 * de chave estrangeira.
 */
export async function lockUser(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
}

/** Sem uso, sem revogação e dentro da validade. */
export function isLinkUsable(
  link: {
    usedAt: Date | null;
    revokedAt: Date | null;
    expiresAt: Date | null;
  },
  now: Date,
): boolean {
  return (
    link.usedAt === null &&
    link.revokedAt === null &&
    link.expiresAt !== null &&
    link.expiresAt > now
  );
}

/**
 * Limites por conta e por tipo: um link por minuto e um máximo na janela de 24
 * horas.
 *
 * @returns o limite atingido, ou null quando cabe mais um link
 */
export async function linkRequestLimit(
  tx: Prisma.TransactionClient,
  userId: string,
  kind: AccountLinkKind,
  now: Date,
): Promise<'TOO_SOON' | 'DAILY' | null> {
  const recent = await tx.accountLink.findMany({
    where: { userId, kind },
    orderBy: { createdAt: 'desc' },
    take: LINK_REQUEST_DAILY_MAX,
    select: { createdAt: true },
  });
  const ageOf = (link: { createdAt: Date }) =>
    now.getTime() - link.createdAt.getTime();

  const latest = recent.at(0);
  if (latest && ageOf(latest) < LINK_REQUEST_INTERVAL_MS) return 'TOO_SOON';
  const oldest = recent.at(LINK_REQUEST_DAILY_MAX - 1);
  if (oldest && ageOf(oldest) < LINK_REQUEST_WINDOW_MS) return 'DAILY';
  return null;
}

/** Os links daquele tipo que ainda serviriam deixam de valer. */
export async function revokeUnusedLinks(
  tx: Prisma.TransactionClient,
  userId: string,
  kind: AccountLinkKind,
  now: Date,
): Promise<void> {
  const unused = { userId, kind, usedAt: null, revokedAt: null };
  // Os que ainda iam sair primeiro, antes de o filtro por revokedAt os
  // esconder.
  await tx.accountLink.updateMany({
    where: { ...unused, status: 'PENDING' },
    data: { revokedAt: now, status: 'SKIPPED' },
  });
  await tx.accountLink.updateMany({
    where: unused,
    data: { revokedAt: now },
  });
}
