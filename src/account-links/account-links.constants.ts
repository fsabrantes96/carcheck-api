const HOUR_MS = 60 * 60_000;

/** Validade de um link, contada da tentativa de envio que o criou. */
export const LINK_VALIDITY_HOURS = 24;
export const LINK_VALIDITY_MS = LINK_VALIDITY_HOURS * HOUR_MS;
/** Um pedido de envio mais velho que isto já não sai. */
export const LINK_MAX_QUEUE_AGE_MS = 24 * HOUR_MS;
/** Intervalo mínimo entre dois links do mesmo tipo na mesma conta. */
export const LINK_REQUEST_INTERVAL_MS = 60_000;
/** Máximo de links do mesmo tipo por conta na janela, o do cadastro incluído. */
export const LINK_REQUEST_DAILY_MAX = 5;
export const LINK_REQUEST_WINDOW_MS = 24 * HOUR_MS;
