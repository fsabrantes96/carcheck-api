/** Ordem de GET /inspectors. */
export const InspectorSort = {
  /** Mais recentes primeiro (a ordem padrão). */
  RECENT: 'RECENT',
  /** Menor preço base primeiro. */
  PRICE_ASC: 'PRICE_ASC',
} as const;
export type InspectorSort = (typeof InspectorSort)[keyof typeof InspectorSort];
