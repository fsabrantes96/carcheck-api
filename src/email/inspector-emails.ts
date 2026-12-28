import { APP_NAME } from './app-name.js';
import { escapeHtml } from './email-common.js';
import { EMAIL_FOOTER, htmlDocument } from './email-content.js';
import type { EmailContent } from './email-content.js';

export interface InspectorEmailData {
  /** Sem barra no fim. */
  webBaseUrl: string;
}

/**
 * Os avisos do perfil de avaliador: um parágrafo e um link. Sem nome, e-mail ou
 * endereço de ninguém: o que não está nos dados não tem como sair.
 */
function profileEmail(
  subject: string,
  paragraph: string,
  linkLabel: string,
  link: string,
): EmailContent {
  return {
    subject,
    text: [paragraph, `${linkLabel}: ${link}`, EMAIL_FOOTER].join('\n\n'),
    html: htmlDocument([
      `<p>${escapeHtml(paragraph)}</p>`,
      `<p><a href="${escapeHtml(link)}">${linkLabel}</a></p>`,
      `<p>${escapeHtml(EMAIL_FOOTER)}</p>`,
    ]),
  };
}

/** Ao administrador: há um perfil novo para conferir. */
export function buildInspectorProfilePendingEmail({
  webBaseUrl,
}: InspectorEmailData): EmailContent {
  return profileEmail(
    'Novo perfil de avaliador para conferir',
    `Um perfil de avaliador novo está esperando a sua conferência no ${APP_NAME}.`,
    'Ver os perfis',
    `${webBaseUrl}/admin/avaliadores`,
  );
}

/** Ao avaliador: o perfil foi verificado. */
export function buildInspectorProfileVerifiedEmail({
  webBaseUrl,
}: InspectorEmailData): EmailContent {
  return profileEmail(
    'Seu perfil de avaliador foi verificado',
    `Seu perfil de avaliador no ${APP_NAME} foi verificado. A partir de agora, você pode aparecer na busca e receber pedidos de avaliação.`,
    'Ver o meu perfil',
    `${webBaseUrl}/perfil-avaliador`,
  );
}
