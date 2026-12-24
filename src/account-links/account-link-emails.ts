import type { EmailContent } from '../email/appointment-emails.js';

export interface EmailVerificationData {
  /** Sem barra no fim. */
  webBaseUrl: string;
  token: string;
}

/** O e-mail com o link de confirmação. */
export function buildEmailVerificationEmail(
  _data: EmailVerificationData,
): EmailContent {
  return { subject: '', text: '', html: '' };
}
