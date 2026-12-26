import { APP_NAME } from '../email/app-name.js';
import { escapeHtml } from '../email/email-common.js';
import type { EmailContent } from '../email/email-content.js';
import { LINK_VALIDITY_HOURS } from './account-links.constants.js';

export interface LinkEmailData {
  /** Sem barra no fim. */
  webBaseUrl: string;
  token: string;
}

/**
 * O e-mail com o link de confirmação. Sem nome de pessoa (quem recebe pode
 * não ser quem criou a conta) e sem o rodapé dos avisos.
 */
export function buildEmailVerificationEmail({
  webBaseUrl,
  token,
}: LinkEmailData): EmailContent {
  // O código vai depois do "#": o navegador não manda o fragmento ao servidor,
  // então ele não chega aos logs de acesso do front nem do proxy.
  const link = `${webBaseUrl}/confirmar-email#codigo=${token}`;
  const intro = `Alguém criou uma conta no ${APP_NAME} com este e-mail. Se foi você, abra o link e confirme.`;
  const linkLabel = 'Confirmar o meu e-mail';
  const validity = `O link vale por ${LINK_VALIDITY_HOURS.EMAIL_VERIFICATION} horas e só pode ser usado uma vez.`;
  const ignore = 'Se não foi você, ignore este e-mail.';

  const text = [
    intro,
    '',
    `${linkLabel}: ${link}`,
    '',
    validity,
    '',
    ignore,
  ].join('\n');

  const html = [
    '<!DOCTYPE html>',
    '<html lang="pt-BR">',
    '<body>',
    `<p>${escapeHtml(intro)}</p>`,
    `<p><a href="${escapeHtml(link)}">${linkLabel}</a></p>`,
    `<p>${escapeHtml(validity)}</p>`,
    `<p>${escapeHtml(ignore)}</p>`,
    '</body>',
    '</html>',
  ].join('\n');

  return { subject: `Confirme o seu e-mail no ${APP_NAME}`, text, html };
}

/** O e-mail com o link da senha esquecida. */
export function buildPasswordResetEmail(_data: LinkEmailData): EmailContent {
  return { subject: '', text: '', html: '' };
}
