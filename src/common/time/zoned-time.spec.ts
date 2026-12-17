import { zonedTimeToUtc } from './zoned-time.js';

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
