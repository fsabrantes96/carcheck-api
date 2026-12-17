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
 * descontar o que já está ocupado nem a antecedência mínima.
 *
 * É aqui que entra a agenda de cada avaliador: hoje a grade é a mesma para
 * todos (as constantes acima); com agenda própria, esta função passa a ler
 * os dias e as horas do avaliador, e a rota continua igual.
 */
export function slotsForDay(
  _day: string,
  _durationMinutes: number,
): ScheduleSlot[] {
  return [];
}
