import { APP_NAME } from './app-name.js';
import { escapeHtml } from './email-common.js';
import { EMAIL_FOOTER, emailDateTime, htmlDocument } from './email-content.js';
import type { EmailContent } from './email-content.js';

export interface PasswordChangedEmailData {
  /** Hora da troca da senha. */
  changedAt: Date;
  /** Sem barra no fim. */
  webBaseUrl: string;
}

/**
 * O aviso de que a senha da conta foi trocada. Sem nome de pessoa, senha, código
 * de link nem endereço IP: o que não está nos dados não tem como sair.
 */
export function buildPasswordChangedEmail({
  changedAt,
  webBaseUrl,
}: PasswordChangedEmailData): EmailContent {
  const paragraphs = [
    `A senha da sua conta no ${APP_NAME} foi trocada em ${emailDateTime(changedAt)} (horário de Brasília). Todos os aparelhos saíram da conta.`,
    'Se foi você, não precisa fazer nada.',
    `Se não foi você, troque primeiro a senha do seu e-mail, porque a troca foi feita por um link enviado para ele. Depois, crie uma senha nova no ${APP_NAME}.`,
  ];
  const linkLabel = 'Criar uma senha nova';
  const link = `${webBaseUrl}/esqueci-minha-senha`;

  const text = [...paragraphs, `${linkLabel}: ${link}`, EMAIL_FOOTER].join(
    '\n\n',
  );

  const html = htmlDocument([
    ...paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`),
    `<p><a href="${escapeHtml(link)}">${linkLabel}</a></p>`,
    `<p>${escapeHtml(EMAIL_FOOTER)}</p>`,
  ]);

  return { subject: 'A senha da sua conta foi trocada', text, html };
}
