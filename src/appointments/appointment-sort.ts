/** Ordem de GET /appointments. */
export const AppointmentSort = {
  /** Pedidos criados mais recentemente primeiro (a ordem padrão). */
  RECENT: 'RECENT',
  /** Por horário da avaliação, do mais cedo ao mais tarde. */
  STARTS_AT_ASC: 'STARTS_AT_ASC',
} as const;
export type AppointmentSort =
  (typeof AppointmentSort)[keyof typeof AppointmentSort];
