/** Quanto tempo o código vale depois de pedido. */
export const PHONE_CODE_TTL_MINUTES = 10;
export const PHONE_CODE_TTL_MS = PHONE_CODE_TTL_MINUTES * 60_000;
/** Intervalo mínimo entre dois códigos da mesma conta. */
export const PHONE_CODE_REQUEST_INTERVAL_MS = 60_000;
/** Janela dos dois limites diários. */
export const PHONE_CODE_DAILY_WINDOW_MS = 24 * 60 * 60_000;
/** Códigos por janela: da mesma conta, e do mesmo celular somando as contas. */
export const PHONE_CODE_DAILY_MAX = 5;
/** No erro de número PHONE_CODE_MAX_ATTEMPTS o código é revogado. */
export const PHONE_CODE_MAX_ATTEMPTS = 5;
