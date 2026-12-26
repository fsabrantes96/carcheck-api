import * as bcrypt from 'bcrypt';

/** Custo do bcrypt, igual no cadastro e na troca de senha. */
export const BCRYPT_ROUNDS = 10;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}
