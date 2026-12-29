import type { Prisma } from '../generated/prisma/client.js';

/**
 * Só o userId das duas linhas: basta saber se existem. CPF, celular, hashes e
 * data de nascimento não são lidos.
 */
export const ACCOUNT_COMPLETE_SELECT = {
  personalData: { select: { userId: true } },
  phone: { select: { userId: true } },
} satisfies Prisma.UserSelect;

/**
 * Conta completa: CPF e data de nascimento salvos e celular confirmado. Não
 * considera o e-mail. A idade não é recalculada: a linha de PersonalData só
 * existe para quem já tinha 18 anos.
 */
export function isAccountComplete(user: {
  personalData?: { userId: string } | null;
  phone?: { userId: string } | null;
}): boolean {
  return Boolean(user.personalData) && Boolean(user.phone);
}
