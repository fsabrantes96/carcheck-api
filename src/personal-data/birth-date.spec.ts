import { brazilianDayOf, isAdult, isBirthDate } from './birth-date.js';

describe('data de nascimento', () => {
  it.each(['1990-05-20', '1900-01-01', '2000-02-29'])('aceita %s', (value) => {
    expect(isBirthDate(value)).toBe(true);
  });

  it.each([
    ['30 de fevereiro', '2000-02-30'],
    ['29 de fevereiro em ano comum', '2001-02-29'],
    ['mês 13', '2000-13-01'],
    ['antes de 1900', '1899-12-31'],
    ['com hora', '1990-05-20T00:00:00Z'],
    ['no formato dd/mm/aaaa', '20/05/1990'],
    ['com espaços', ' 1990-05-20 '],
    ['um número', 19900520],
    ['nada', undefined],
  ])('recusa %s', (_case, value) => {
    expect(isBirthDate(value)).toBe(false);
  });

  it.each([
    ['2030-01-02T02:59:59.999Z', '2030-01-01'],
    ['2030-01-02T03:00:00.000Z', '2030-01-02'],
  ])('o instante %s é o dia %s em Brasília', (instant, day) => {
    expect(brazilianDayOf(new Date(instant))).toBe(day);
  });

  it.each([
    ['um dia antes de fazer 18', '2012-06-15', '2030-06-14', false],
    ['no dia em que faz 18', '2012-06-15', '2030-06-15', true],
    ['depois de fazer 18', '2012-06-15', '2030-06-16', true],
    ['29/02, em 28/02 de ano comum', '2012-02-29', '2030-02-28', false],
    ['29/02, em 01/03 de ano comum', '2012-02-29', '2030-03-01', true],
  ])('é maior de idade %s', (_case, birthDate, today, expected) => {
    expect(isAdult(birthDate, today)).toBe(expected);
  });
});
