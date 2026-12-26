import { APP_NAME } from '../email/app-name.js';
import { escapeHtml } from '../email/email-common.js';
import type { EmailContent } from '../email/email-content.js';
import { LINK_VALIDITY_HOURS } from './account-links.constants.js';

export interface LinkEmailData {
  /** Sem barra no fim. */
  webBaseUrl: string;
  token: string;
}

/** As frases de um e-mail com um link da conta. */
interface LinkEmail {
  subject: string;
  intro: string;
  /** Caminho no front, a partir do webBaseUrl. */
  path: string;
  linkLabel: string;
  validity: string;
  ignore: string;
}

/**
 * Monta um e-mail com um link da conta. Sem nome de pessoa (quem recebe pode
 * não ser quem criou a conta) e sem o rodapé dos avisos.
 */
function buildLinkEmail(
  { webBaseUrl, token }: LinkEmailData,
  { subject, intro, path, linkLabel, validity, ignore }: LinkEmail,
): EmailContent {
  // O código vai depois do "#": o navegador não manda o fragmento ao servidor,
  // então ele não chega aos logs de acesso do front nem do proxy.
  const link = `${webBaseUrl}${path}#codigo=${token}`;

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

  return { subject, text, html };
}

/** O e-mail com o link de confirmação. */
export function buildEmailVerificationEmail(data: LinkEmailData): EmailContent {
  return buildLinkEmail(data, {
    subject: `Confirme o seu e-mail no ${APP_NAME}`,
    intro: `Alguém criou uma conta no ${APP_NAME} com este e-mail. Se foi você, abra o link, entre na sua conta e confirme.`,
    path: '/confirmar-email',
    linkLabel: 'Confirmar o meu e-mail',
    validity: `O link vale por ${LINK_VALIDITY_HOURS.EMAIL_VERIFICATION} horas e só pode ser usado uma vez.`,
    ignore: 'Se não foi você, ignore este e-mail.',
  });
}

/** O e-mail com o link da senha esquecida. */
export function buildPasswordResetEmail(data: LinkEmailData): EmailContent {
  return buildLinkEmail(data, {
    subject: `Troque a sua senha no ${APP_NAME}`,
    intro: `Recebemos um pedido para trocar a senha da sua conta no ${APP_NAME}.`,
    path: '/nova-senha',
    linkLabel: 'Trocar a minha senha',
    validity: `O link vale por ${LINK_VALIDITY_HOURS.PASSWORD_RESET} hora e só pode ser usado uma vez. Depois da troca, todos os aparelhos saem da sua conta.`,
    ignore:
      'Se não foi você, ignore este e-mail. A sua senha continua a mesma.',
  });
}
