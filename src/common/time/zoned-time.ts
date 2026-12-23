/*
 * Datas e horas num fuso IANA (ex.: America/Sao_Paulo), sem dependência e sem
 * deslocamento fixo: o deslocamento de cada instante vem do `Intl`, que usa a
 * base de fusos do Node. Se o horário de verão voltar, nada aqui muda. Nada
 * lê o fuso da máquina.
 *
 * Um "dia" é o texto aaaa-mm-dd no calendário do fuso.
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** O relógio de parede do fuso no instante, lido como se fosse UTC (em ms). */
function wallClockAsUtc(instant: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(instant))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
}

function parseDay(day: string): [number, number, number] {
  const [year, month, date] = day.split('-').map(Number);
  return [year, month, date];
}

/**
 * Instante UTC em que um relógio de parede marca `minuteOfDay` (minutos desde
 * a meia-noite) no dia `day` (aaaa-mm-dd) do fuso `timeZone` (nome IANA).
 */
export function zonedTimeToUtc(
  day: string,
  minuteOfDay: number,
  timeZone: string,
): Date {
  const [year, month, date] = parseDay(day);
  // O relógio de parede lido como UTC; o deslocamento é a diferença entre o
  // que o fuso marca e o instante real. Duas passadas: o deslocamento do
  // palpite pode não ser o do instante certo perto de uma virada.
  const wall = Date.UTC(year, month - 1, date) + minuteOfDay * MINUTE_MS;
  const first = wall - (wallClockAsUtc(wall, timeZone) - wall);
  const second = wall - (wallClockAsUtc(first, timeZone) - first);
  return new Date(second);
}

/** O dia (aaaa-mm-dd) em que o instante cai no fuso. */
export function zonedDayOf(instant: Date, timeZone: string): string {
  return new Date(wallClockAsUtc(instant.getTime(), timeZone))
    .toISOString()
    .slice(0, 10);
}

/** O instante no fuso, para leitura: "24/12/2026 às 15:00". */
export function formatZonedDateTime(instant: Date, timeZone: string): string {
  const wall = new Date(
    wallClockAsUtc(instant.getTime(), timeZone),
  ).toISOString();
  const [year, month, date] = wall.slice(0, 10).split('-');
  return `${date}/${month}/${year} às ${wall.slice(11, 16)}`;
}

/** O dia `count` dias depois (ou antes, se negativo) de `day`. */
export function addDays(day: string, count: number): string {
  const [year, month, date] = parseDay(day);
  return new Date(Date.UTC(year, month - 1, date) + count * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/** Dia da semana de `day` (0 = domingo ... 6 = sábado). */
export function weekdayOf(day: string): number {
  const [year, month, date] = parseDay(day);
  return new Date(Date.UTC(year, month - 1, date)).getUTCDay();
}
