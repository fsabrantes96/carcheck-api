import { slotsForDay } from './inspector-schedule.js';

/**
 * Os esperados são instantes UTC escritos à mão (em janeiro de 2030 Brasília
 * está em -03:00, sem horário de verão), então nada depende do fuso da
 * máquina.
 */
function starts(day: string, durationMinutes = 60): string[] {
  return slotsForDay(day, durationMinutes).map((slot) =>
    slot.startsAt.toISOString(),
  );
}

describe('slotsForDay', () => {
  it('segunda-feira: dez horários de uma hora, das 8h às 17h (começo), em Brasília', () => {
    expect(
      slotsForDay('2030-01-07', 60).map((s) => [s.startsAt, s.endsAt]),
    ).toEqual(
      [11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map((hour) => [
        new Date(`2030-01-07T${hour}:00:00.000Z`),
        new Date(`2030-01-07T${hour + 1}:00:00.000Z`),
      ]),
    );
  });

  it('a semana inteira: seis dias cheios, de segunda a sábado, e o domingo vazio', () => {
    const week = ['07', '08', '09', '10', '11', '12', '13'].map(
      (d) => starts(`2030-01-${d}`).length,
    );

    expect(week).toEqual([10, 10, 10, 10, 10, 10, 0]);
  });

  it('duração de 90 minutos: o horário que passaria das 18h sai', () => {
    expect(starts('2030-01-07', 90)).toEqual([
      '2030-01-07T11:00:00.000Z',
      '2030-01-07T12:30:00.000Z',
      '2030-01-07T14:00:00.000Z',
      '2030-01-07T15:30:00.000Z',
      '2030-01-07T17:00:00.000Z',
      '2030-01-07T18:30:00.000Z',
    ]);
  });

  it('duração de 90 minutos: o último horário termina às 17h, e não às 18h30', () => {
    const slots = slotsForDay('2030-01-07', 90);

    expect(slots.at(-1)?.endsAt.toISOString()).toBe('2030-01-07T20:00:00.000Z');
  });

  it('duração de 600 minutos: um horário só, das 8h às 18h', () => {
    expect(
      slotsForDay('2030-01-07', 600).map((s) => [
        s.startsAt.toISOString(),
        s.endsAt.toISOString(),
      ]),
    ).toEqual([['2030-01-07T11:00:00.000Z', '2030-01-07T21:00:00.000Z']]);
  });

  it('usa o deslocamento do dia: em janeiro de 2018, com horário de verão, o primeiro horário é 10:00Z', () => {
    expect(starts('2018-01-08')[0]).toBe('2018-01-08T10:00:00.000Z');
  });
});
