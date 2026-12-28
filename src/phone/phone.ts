import { PHONE_MAX_LENGTH } from '../common/limits.js';

export const INVALID_PHONE_MESSAGE = 'Celular inválido';

/** Os 67 DDDs que existem. */
const AREA_CODES: ReadonlySet<string> = new Set(
  [
    11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35,
    37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 49, 51, 53, 54, 55, 61, 62, 63, 64,
    65, 66, 67, 68, 69, 71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88,
    89, 91, 92, 93, 94, 95, 96, 97, 98, 99,
  ].map(String),
);

/** +55 opcional, DDD e um número de 9 dígitos começado por 9. */
const MOBILE = /^(?:\+55)?(\d{2})(9\d{8})$/;

/**
 * Aceita o celular brasileiro com ou sem espaços, parênteses, hífen e +55, e
 * devolve 55 + DDD + número (5515999991234), o único formato guardado. Null
 * quando não é um celular.
 */
export function normalizePhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length > PHONE_MAX_LENGTH) return null;
  const match = MOBILE.exec(trimmed.replace(/[ ()-]/g, ''));
  if (!match || !AREA_CODES.has(match[1])) return null;
  return `55${match[1]}${match[2]}`;
}

/** Recebe o celular normalizado: só o DDD e os quatro últimos dígitos saem. */
export function maskPhone(phone: string): string {
  return `(${phone.slice(2, 4)}) *****-${phone.slice(-4)}`;
}
