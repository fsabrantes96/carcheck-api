import { formatZonedDateTime } from '../common/time/zoned-time.js';
import type { EmailKind } from '../generated/prisma/client.js';
import { APP_NAME } from './app-name.js';

/** Fuso das datas nos e-mails, para todos os destinatários. */
const EMAIL_TIME_ZONE = 'America/Sao_Paulo';

/**
 * Tudo o que os avisos de pedido mostram. Sem nome de pessoa e sem endereço
 * completo: o que não está aqui não tem como sair no e-mail.
 */
export interface AppointmentEmailData {
  /** Título do anúncio, digitado pelo vendedor. */
  title: string;
  startsAt: Date;
  /** Prazo para o destinatário responder. */
  expiresAt: Date;
  neighborhood: string | null;
  city: string | null;
  /** Sem barra no fim. */
  webBaseUrl: string;
}

export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

interface Template {
  /** Nunca leva texto digitado por usuário. */
  subject: string;
  intro: (title: string) => string;
  /** Aba de "Meus agendamentos" no front (parâmetro `visao`). */
  view: 'vendedor' | 'avaliador';
}

/** Um aviso novo entra aqui; o Record não compila sem o texto dele. */
const TEMPLATES: Record<EmailKind, Template> = {
  SELLER_REQUEST_PENDING: {
    subject: `Novo pedido de avaliação no ${APP_NAME}`,
    intro: (title) =>
      `Você recebeu um pedido de avaliação para o seu anúncio "${title}".`,
    view: 'vendedor',
  },
  INSPECTOR_REQUEST_PENDING: {
    subject: 'Um pedido de avaliação espera a sua resposta',
    intro: (title) =>
      `O vendedor aprovou um pedido de avaliação do carro "${title}".`,
    view: 'avaliador',
  },
};

const LINK_LABEL = 'Ver o pedido';
const FOOTER = `Você recebeu este e-mail porque tem uma conta no ${APP_NAME}.`;

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

/** Monta o assunto e o corpo, em texto puro e em HTML simples. */
export function buildAppointmentEmail(
  kind: EmailKind,
  data: AppointmentEmailData,
): EmailContent {
  const { subject, intro, view } = TEMPLATES[kind];
  // Uma quebra de linha no título criaria uma linha com cara de texto nosso.
  const opening = intro(data.title.replace(/\s+/g, ' ').trim());
  const when = `Data: ${formatZonedDateTime(data.startsAt, EMAIL_TIME_ZONE)} (horário de Brasília)`;
  const where =
    data.neighborhood && data.city
      ? [`Local: ${data.neighborhood}, ${data.city}`]
      : [];
  const deadline = `Responda até ${formatZonedDateTime(data.expiresAt, EMAIL_TIME_ZONE)}. Depois disso, o pedido vence.`;
  const link = `${data.webBaseUrl}/agendamentos?visao=${view}`;

  const text = [
    opening,
    '',
    when,
    ...where,
    '',
    deadline,
    '',
    `${LINK_LABEL}: ${link}`,
    '',
    FOOTER,
  ].join('\n');

  const html = [
    '<!DOCTYPE html>',
    '<html lang="pt-BR">',
    '<body>',
    `<p>${escapeHtml(opening)}</p>`,
    `<p>${[when, ...where].map(escapeHtml).join('<br>')}</p>`,
    `<p>${escapeHtml(deadline)}</p>`,
    `<p><a href="${escapeHtml(link)}">${LINK_LABEL}</a></p>`,
    `<p>${escapeHtml(FOOTER)}</p>`,
    '</body>',
    '</html>',
  ].join('\n');

  return { subject, text, html };
}
