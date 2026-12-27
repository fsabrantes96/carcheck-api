/** Filtro de GET /admin/inspectors. */
export const AdminInspectorStatus = {
  /** Sem verificação. */
  PENDING: 'PENDING',
  VERIFIED: 'VERIFIED',
} as const;
export type AdminInspectorStatus =
  (typeof AdminInspectorStatus)[keyof typeof AdminInspectorStatus];
