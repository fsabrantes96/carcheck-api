import { zonedTimeToUtc } from './zoned-time.js';
import { addDays, weekdayOf, zonedDayOf } from './zoned-time.js';

/**
 * Os esperados são instantes UTC escritos à mão: nada aqui lê o fuso da
 * máquina, então o resultado é o mesmo em qualquer computador e no CI.
 */
describe('zonedTimeToUtc', () => {
  it.each([
    [
      'Brasília sem horário de verão (-03:00)',
      '2030-01-07',
      480,
      'America/Sao_Paulo',
      '2030-01-07T11:00:00.000Z',
    ],
    [
      'Brasília no horário de verão de 2018 (-02:00)',
      '2018-01-08',
      480,
      'America/Sao_Paulo',
      '2018-01-08T10:00:00.000Z',
    ],
    [
      'Brasília no dia em que o horário de verão de 2018 começou',
      '2018-11-04',
      480,
      'America/Sao_Paulo',
      '2018-11-04T10:00:00.000Z',
    ],
    [
      'Brasília no dia em que o horário de verão de 2018 acabou',
      '2018-02-18',
      480,
      'America/Sao_Paulo',
      '2018-02-18T11:00:00.000Z',
    ],
    [
      'minutos que não são hora cheia (9h30)',
      '2030-01-07',
      570,
      'America/Sao_Paulo',
      '2030-01-07T12:30:00.000Z',
    ],
    [
      'Manaus (-04:00)',
      '2030-01-07',
      480,
      'America/Manaus',
      '2030-01-07T12:00:00.000Z',
    ],
    ['UTC', '2030-01-07', 480, 'UTC', '2030-01-07T08:00:00.000Z'],
  ])('%s', (_name, day, minuteOfDay, timeZone, expected) => {
    expect(zonedTimeToUtc(day, minuteOfDay, timeZone).toISOString()).toBe(
      expected,
    );
  });
});

describe('zonedDayOf', () => {
  it('um milissegundo antes da meia-noite de Brasília ainda é o dia anterior', () => {
    expect(
      zonedDayOf(new Date('2030-01-04T02:59:59.999Z'), 'America/Sao_Paulo'),
    ).toBe('2030-01-03');
  });

  it('à meia-noite de Brasília o dia vira', () => {
    expect(
      zonedDayOf(new Date('2030-01-04T03:00:00.000Z'), 'America/Sao_Paulo'),
    ).toBe('2030-01-04');
  });
});

describe('addDays', () => {
  it.each([
    ['dentro do mês', '2030-01-07', 3, '2030-01-10'],
    ['virada de mês', '2030-01-31', 1, '2030-02-01'],
    ['virada de ano', '2030-12-31', 1, '2031-01-01'],
    ['28 de fevereiro de 2028 (ano bissexto)', '2028-02-28', 1, '2028-02-29'],
    ['dias para trás', '2030-03-01', -1, '2030-02-28'],
  ])('%s', (_name, day, count, expected) => {
    expect(addDays(day, count)).toBe(expected);
  });
});

describe('weekdayOf', () => {
  it.each([
    ['domingo', '2030-01-13', 0],
    ['segunda-feira', '2030-01-07', 1],
  ])('%s', (_name, day, expected) => {
    expect(weekdayOf(day)).toBe(expected);
  });
});
