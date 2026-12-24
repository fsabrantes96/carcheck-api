import type { Participant } from '../appointments/appointments.state-machine.js';
import { formatZonedDateTime } from '../common/time/zoned-time.js';
import type {
  AppointmentActor,
  EmailKind,
} from '../generated/prisma/client.js';
import { APP_NAME } from './app-name.js';

/** Fuso das datas nos e-mails, para todos os destinatários. */
const EMAIL_TIME_ZONE = 'America/Sao_Paulo';

/**
 * Tudo o que os avisos do agendamento usam. Sem nome de pessoa, sem endereço
 * completo, sem preço e sem o laudo: o que não está aqui não tem como sair no
 * e-mail.
 */
export interface AppointmentEmailData {
  appointmentId: string;
  /** Papel do destinatário neste agendamento. */
  recipient: Participant;
  /**
   * Quem encerrou o agendamento; na recusa e no cancelamento, o texto depende
   * disto.
   */
  endedBy: AppointmentActor | null;
  /** Aprovação do vendedor; no vencimento, diz quem não respondeu. */
  sellerAcceptedAt: Date | null;
  /** Título do anúncio, digitado pelo vendedor. */
  title: string;
  startsAt: Date;
  /** Prazo para o destinatário responder, nos avisos de pedido pendente. */
  expiresAt: Date | null;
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

/** O que muda no corpo de um aviso para outro. */
interface Body {
  intro: string;
  /** Data e, quando couber, local: um parágrafo só. */
  details: string[];
  /** Frase depois dos dados. */
  note?: string;
  linkLabel: string;
  /** Caminho no front, a partir do webBaseUrl. */
  path: string;
}

interface Template {
  /** Nunca leva texto digitado por usuário. */
  subject: string;
  /** `title` já vem numa linha só. */
  body: (data: AppointmentEmailData, title: string) => Body;
}

const dateTime = (date: Date) => formatZonedDateTime(date, EMAIL_TIME_ZONE);

const dateLine = ({ startsAt }: AppointmentEmailData) =>
  `Data: ${dateTime(startsAt)} (horário de Brasília)`;

const placeLines = ({ neighborhood, city }: AppointmentEmailData) =>
  neighborhood && city ? [`Local: ${neighborhood}, ${city}`] : [];

/** Aba de "Meus agendamentos" no front (parâmetro `visao`). */
const listPath = (view: 'comprador' | 'vendedor' | 'avaliador') =>
  `/agendamentos?visao=${view}`;

/** Aviso de um pedido que espera a resposta do destinatário. */
function pendingBody(
  data: AppointmentEmailData,
  intro: string,
  view: 'vendedor' | 'avaliador',
): Body {
  return {
    intro,
    details: [dateLine(data), ...placeLines(data)],
    note:
      data.expiresAt === null
        ? undefined
        : `Responda até ${dateTime(data.expiresAt)}. Depois disso, o pedido vence.`,
    linkLabel: 'Ver o pedido',
    path: listPath(view),
  };
}

/** Como o cancelamento chama quem cancelou. O SYSTEM não cancela. */
const CANCELLED_BY: Record<Participant, string> = {
  BUYER: 'O comprador',
  SELLER: 'O vendedor',
  INSPECTOR: 'O avaliador',
};

/** A aba de "Meus agendamentos" de cada papel. */
const VIEW_OF = {
  BUYER: 'comprador',
  SELLER: 'vendedor',
  INSPECTOR: 'avaliador',
} as const satisfies Record<Participant, string>;

/** Um aviso novo entra aqui; o Record não compila sem o texto dele. */
const TEMPLATES: Record<EmailKind, Template> = {
  SELLER_REQUEST_PENDING: {
    subject: `Novo pedido de avaliação no ${APP_NAME}`,
    body: (data, title) =>
      pendingBody(
        data,
        `Você recebeu um pedido de avaliação para o seu anúncio "${title}".`,
        'vendedor',
      ),
  },
  INSPECTOR_REQUEST_PENDING: {
    subject: 'Um pedido de avaliação espera a sua resposta',
    body: (data, title) =>
      pendingBody(
        data,
        `O vendedor aprovou um pedido de avaliação do carro "${title}".`,
        'avaliador',
      ),
  },
  APPOINTMENT_CONFIRMED: {
    subject: `Avaliação confirmada no ${APP_NAME}`,
    body: (data, title) => {
      const buyer = data.recipient === 'BUYER';
      return {
        intro: buyer
          ? `O avaliador confirmou a avaliação do carro "${title}".`
          : `O avaliador confirmou a avaliação do seu anúncio "${title}".`,
        details: [dateLine(data), ...placeLines(data)],
        note: 'O endereço completo está em Meus agendamentos.',
        linkLabel: 'Ver o agendamento',
        path: listPath(buyer ? 'comprador' : 'vendedor'),
      };
    },
  },
  APPOINTMENT_DECLINED: {
    subject: 'Pedido de avaliação recusado',
    body: (data, title) => {
      const common = { details: [dateLine(data)], linkLabel: 'Ver o pedido' };
      if (data.recipient !== 'BUYER') {
        return {
          ...common,
          intro: `O avaliador recusou o pedido de avaliação do seu anúncio "${title}".`,
          path: listPath('vendedor'),
        };
      }
      const path = listPath('comprador');
      if (data.endedBy === 'SELLER') {
        return {
          ...common,
          intro: `O vendedor recusou o seu pedido de avaliação do carro "${title}".`,
          path,
        };
      }
      return {
        ...common,
        intro: `O avaliador recusou o seu pedido de avaliação do carro "${title}".`,
        note: 'Você pode fazer um pedido a outro avaliador.',
        path,
      };
    },
  },
  REPORT_READY: {
    subject: 'O laudo da avaliação está pronto',
    body: (data, title) => ({
      intro: `O laudo da avaliação do carro "${title}" está pronto.`,
      details: [dateLine(data)],
      note: 'Para ler o laudo, entre na sua conta.',
      linkLabel: 'Ver o laudo',
      path: `/agendamentos/${data.appointmentId}/laudo`,
    }),
  },
  REQUEST_APPROVED: {
    subject: 'O vendedor aprovou o seu pedido de avaliação',
    body: (data, title) => ({
      intro: `O vendedor aprovou o seu pedido de avaliação do carro "${title}". Agora falta só a confirmação do avaliador.`,
      details: [dateLine(data), ...placeLines(data)],
      note:
        data.expiresAt === null
          ? undefined
          : `O avaliador tem até ${dateTime(data.expiresAt)} para responder.`,
      linkLabel: 'Ver o pedido',
      path: listPath('comprador'),
    }),
  },
  APPOINTMENT_CANCELLED: {
    subject: 'Avaliação cancelada',
    body: (data, title) => {
      // O CHECK exige endedBy em CANCELLED, e só um participante cancela.
      const who = CANCELLED_BY[data.endedBy as Participant];
      return {
        intro:
          data.recipient === 'SELLER'
            ? `${who} cancelou a avaliação do seu anúncio "${title}".`
            : `${who} cancelou a avaliação do carro "${title}".`,
        details: [dateLine(data)],
        note: 'Esta avaliação não vai mais acontecer.',
        linkLabel: 'Ver o agendamento',
        path: listPath(VIEW_OF[data.recipient]),
      };
    },
  },
  APPOINTMENT_EXPIRED: {
    subject: 'Pedido de avaliação sem resposta',
    body: (data, title) => {
      const common = { details: [dateLine(data)], linkLabel: 'Ver o pedido' };
      // O avaliador não recebe aviso de vencimento.
      if (data.recipient !== 'BUYER') {
        return {
          ...common,
          intro: `O avaliador não respondeu a tempo, e o pedido de avaliação do seu anúncio "${title}" venceu.`,
          path: listPath('vendedor'),
        };
      }
      const path = listPath('comprador');
      if (data.sellerAcceptedAt === null) {
        return {
          ...common,
          intro: `O vendedor não respondeu a tempo, e o seu pedido de avaliação do carro "${title}" venceu.`,
          note: 'Se quiser, faça um novo pedido.',
          path,
        };
      }
      return {
        ...common,
        intro: `O avaliador não respondeu a tempo, e o seu pedido de avaliação do carro "${title}" venceu.`,
        note: 'Você pode fazer um pedido a outro avaliador.',
        path,
      };
    },
  },
  // Sem "amanhã": o lembrete atrasado pode sair no próprio dia.
  APPOINTMENT_REMINDER: {
    subject: 'Lembrete da sua avaliação',
    body: (data, title) => ({
      intro:
        data.recipient === 'SELLER'
          ? `A avaliação do seu anúncio "${title}" está chegando.`
          : `A avaliação do carro "${title}" está chegando.`,
      details: [dateLine(data), ...placeLines(data)],
      note:
        data.recipient === 'INSPECTOR'
          ? 'Se não puder atender, cancele em Meus agendamentos para avisar os outros participantes.'
          : 'O endereço completo está em Meus agendamentos. Se não puder ir, cancele por lá para avisar os outros participantes.',
      linkLabel: 'Ver o agendamento',
      path: listPath(VIEW_OF[data.recipient]),
    }),
  },
};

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
  const { subject, body } = TEMPLATES[kind];
  // Uma quebra de linha no título criaria uma linha com cara de texto nosso.
  const title = data.title.replace(/\s+/g, ' ').trim();
  const { intro, details, note, linkLabel, path } = body(data, title);
  const link = `${data.webBaseUrl}${path}`;

  const text = [
    intro,
    '',
    ...details,
    '',
    ...(note ? [note, ''] : []),
    `${linkLabel}: ${link}`,
    '',
    FOOTER,
  ].join('\n');

  const html = [
    '<!DOCTYPE html>',
    '<html lang="pt-BR">',
    '<body>',
    `<p>${escapeHtml(intro)}</p>`,
    `<p>${details.map(escapeHtml).join('<br>')}</p>`,
    ...(note ? [`<p>${escapeHtml(note)}</p>`] : []),
    `<p><a href="${escapeHtml(link)}">${linkLabel}</a></p>`,
    `<p>${escapeHtml(FOOTER)}</p>`,
    '</body>',
    '</html>',
  ].join('\n');

  return { subject, text, html };
}
