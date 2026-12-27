import type { Prisma } from '../../generated/prisma/client.js';

/**
 * Trava a linha do usuário até o fim da transação, para duas transações da
 * mesma conta entrarem em fila. FOR NO KEY UPDATE conflita consigo mesmo sem
 * bloquear as checagens de chave estrangeira.
 */
export async function lockUser(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
}
