import { weekdayOf, zonedTimeToUtc } from '../common/time/zoned-time.js';

/** Fuso da grade: todos os avaliadores usam o de Brasília nesta versão. */
export const SCHEDULE_TIME_ZONE = 'America/Sao_Paulo';

/** Dias de atendimento (0 = domingo ... 6 = sábado): segunda a sábado. */
export const SERVICE_WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5, 6];

/** Início e fim do atendimento, em minutos desde a meia-noite (8h às 18h). */
export const SERVICE_START_MINUTE = 8 * 60;
export const SERVICE_END_MINUTE = 18 * 60;

export interface ScheduleSlot {
  startsAt: Date;
  endsAt: Date;
}

/**
 * Os horários de atendimento de um dia (aaaa-mm-dd no fuso da grade), sem
 * descontar o que já está ocupado nem a antecedência mínima. O último horário
 * termina até o fim do atendimento: um que passaria dele não entra.
 *
 * É aqui que entra a agenda de cada avaliador: hoje a grade é a mesma para
 * todos (as constantes acima); com agenda própria, esta função passa a ler
 * os dias e as horas do avaliador. Com o fuso no perfil, o serviço também
 * muda: InspectorAvailabilityService calcula o primeiro e o último dia
 * possíveis com SCHEDULE_TIME_ZONE. A rota e o formato da resposta continuam
 * iguais.
 */
export function slotsForDay(
  day: string,
  durationMinutes: number,
): ScheduleSlot[] {
  if (!SERVICE_WEEKDAYS.includes(weekdayOf(day))) return [];

  const slots: ScheduleSlot[] = [];
  for (
    let start = SERVICE_START_MINUTE;
    start + durationMinutes <= SERVICE_END_MINUTE;
    start += durationMinutes
  ) {
    const startsAt = zonedTimeToUtc(day, start, SCHEDULE_TIME_ZONE);
    slots.push({
      startsAt,
      endsAt: new Date(startsAt.getTime() + durationMinutes * 60_000),
    });
  }
  return slots;
}
