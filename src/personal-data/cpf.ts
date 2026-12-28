export const INVALID_CPF_MESSAGE = 'CPF inválido';

/** Os dois formatos aceitos na entrada: 11 dígitos ou 000.000.000-00. */
export const CPF_INPUT_PATTERN = String.raw`^(\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$`;

const FORMATTED = /^\d{3}\.\d{3}\.\d{3}-\d{2}$/;

/**
 * Tira os espaços das pontas e, no formato 000.000.000-00, a pontuação. O que
 * não é texto, ou tem outro formato, segue para a validação recusar.
 */
export function normalizeCpf(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  return FORMATTED.test(text) ? text.replace(/\D/g, '') : text;
}

/** O dígito verificador dos `length` primeiros dígitos. */
function checkDigit(digits: string, length: number): number {
  let sum = 0;
  for (let i = 0; i < length; i++) sum += Number(digits[i]) * (length + 1 - i);
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

/** 11 dígitos, não todos iguais, com os dois verificadores certos. */
export function isValidCpf(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{11}$/.test(value)) return false;
  if (/^(\d)\1{10}$/.test(value)) return false;
  return (
    checkDigit(value, 9) === Number(value[9]) &&
    checkDigit(value, 10) === Number(value[10])
  );
}

/** Só os dois últimos dígitos aparecem. */
export function maskCpf(cpf: string): string {
  return `***.***.***-${cpf.slice(-2)}`;
}
