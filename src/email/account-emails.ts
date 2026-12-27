import type { EmailContent } from './email-content.js';

export interface PasswordChangedEmailData {
  /** Hora da troca da senha. */
  changedAt: Date;
  /** Sem barra no fim. */
  webBaseUrl: string;
}

/** O aviso de que a senha da conta foi trocada. */
export function buildPasswordChangedEmail(
  _data: PasswordChangedEmailData,
): EmailContent {
  return { subject: '', text: '', html: '' };
}
