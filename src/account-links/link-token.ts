import { createHash, randomBytes } from 'node:crypto';

const TOKEN_BYTES = 32;

/** Código de um link novo. Nunca vai para log, resposta nem mensagem de erro. */
export function generateLinkToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

/**
 * O que se guarda no banco no lugar do código. SHA-256 basta: o código é
 * aleatório e longo, não há o que adivinhar como numa senha.
 */
export function hashLinkToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
