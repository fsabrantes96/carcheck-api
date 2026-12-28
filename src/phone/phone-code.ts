import { randomInt } from 'node:crypto';
import { PHONE_CODE_LENGTH } from '../common/limits.js';
import { APP_NAME } from '../email/app-name.js';
import { PHONE_CODE_TTL_MINUTES } from './phone.constants.js';

/** Sorteio criptográfico, com os zeros à esquerda. */
export function generatePhoneCode(
  random: (max: number) => number = (max) => randomInt(max),
): string {
  return String(random(10 ** PHONE_CODE_LENGTH)).padStart(
    PHONE_CODE_LENGTH,
    '0',
  );
}

export function phoneCodeSms(code: string): string {
  return `${APP_NAME}: ${code} é o seu código. Vale por ${PHONE_CODE_TTL_MINUTES} minutos. Não passe para ninguém.`;
}
