import { zonedDayOf } from '../common/time/zoned-time.js';

export const INVALID_BIRTH_DATE_MESSAGE = 'Data de nascimento inválida';

/** A data de nascimento mais antiga aceita. */
export const BIRTH_DATE_MIN = '1900-01-01';

export const ADULT_AGE_YEARS = 18;

/** O fuso que diz qual é o dia de hoje. */
const TIME_ZONE = 'America/Sao_Paulo';

/**
 * Texto aaaa-mm-dd de uma data que existe, a partir de 1900. Se é futura
 * depende do dia de hoje e é conferido no serviço.
 */
export function isBirthDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  if (value < BIRTH_DATE_MIN) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  // O Date rola o que não existe (30/02 vira 01/03 ou 02/03).
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** O dia (aaaa-mm-dd) do instante em Brasília. */
export function brazilianDayOf(instant: Date): string {
  return zonedDayOf(instant, TIME_ZONE);
}

/**
 * Se quem nasceu em `birthDate` já fez 18 anos no dia `today`. A comparação é
 * por texto: para quem nasceu em 29/02, num ano comum "aaaa-02-29" fica depois
 * de "aaaa-02-28" e antes de "aaaa-03-01", então os 18 chegam em 1º de março.
 */
export function isAdult(birthDate: string, today: string): boolean {
  const year = Number(birthDate.slice(0, 4)) + ADULT_AGE_YEARS;
  return `${year}${birthDate.slice(4)}` <= today;
}
