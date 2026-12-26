import type { AccountLinkKind } from '../generated/prisma/client.js';

const HOUR_MS = 60 * 60_000;

/** Validade de um link, contada da tentativa de envio que o criou. */
export const LINK_VALIDITY_HOURS: Record<AccountLinkKind, number> = {
  EMAIL_VERIFICATION: 24,
  PASSWORD_RESET: 1,
};
export const linkValidityMs = (kind: AccountLinkKind): number =>
  LINK_VALIDITY_HOURS[kind] * HOUR_MS;
/** Um pedido de envio mais velho que isto já não sai. */
export const LINK_MAX_QUEUE_AGE_MS: Record<AccountLinkKind, number> = {
  EMAIL_VERIFICATION: 24 * HOUR_MS,
  PASSWORD_RESET: HOUR_MS,
};
/** Intervalo mínimo entre dois links do mesmo tipo na mesma conta. */
export const LINK_REQUEST_INTERVAL_MS = 60_000;
/** Máximo de links do mesmo tipo por conta na janela, o do cadastro incluído. */
export const LINK_REQUEST_DAILY_MAX = 5;
export const LINK_REQUEST_WINDOW_MS = 24 * HOUR_MS;
