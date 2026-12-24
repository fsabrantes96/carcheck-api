/** O que as filas de envio (avisos e links da conta) têm em comum. */

/** Mensagens reservadas por execução. */
export const BATCH_SIZE = 20;
/** Por quanto tempo a reserva esconde a mensagem das outras execuções. */
export const LEASE_MINUTES = 5;
/** Espera depois de cada falha; a falha seguinte à última é definitiva. */
export const RETRY_DELAYS_MINUTES = [1, 5, 15, 60];

export const minutesAfter = (from: Date, minutes: number) =>
  new Date(from.getTime() + minutes * 60_000);

/**
 * O que se guarda e se registra de um erro de envio: só o código ou, sem um,
 * o nome específico do erro (o genérico "Error" não diz nada). A mensagem
 * original pode trazer o endereço do destinatário.
 */
export function errorCodeOf(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const { code, responseCode } = error as {
      code?: unknown;
      responseCode?: unknown;
    };
    if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,39}$/.test(code)) {
      return code;
    }
    if (Number.isInteger(responseCode)) return `SMTP_${String(responseCode)}`;
    if (
      error instanceof Error &&
      error.name !== 'Error' &&
      /^[A-Za-z0-9]{1,40}$/.test(error.name)
    ) {
      return error.name;
    }
  }
  return 'ERRO_DESCONHECIDO';
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}
