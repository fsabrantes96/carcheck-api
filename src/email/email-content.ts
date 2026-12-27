import { formatZonedDateTime } from '../common/time/zoned-time.js';
import { APP_NAME } from './app-name.js';

/** Assunto e corpo de um e-mail pronto, sem o destinatário. */
export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

/** Fuso das datas nos e-mails, para todos os destinatários. */
const EMAIL_TIME_ZONE = 'America/Sao_Paulo';

export const emailDateTime = (date: Date) =>
  formatZonedDateTime(date, EMAIL_TIME_ZONE);

/** Rodapé dos avisos; os e-mails com link da conta não o levam. */
export const EMAIL_FOOTER = `Você recebeu este e-mail porque tem uma conta no ${APP_NAME}.`;

/** A página HTML simples dos avisos, com os parágrafos já montados. */
export const htmlDocument = (paragraphs: string[]) =>
  [
    '<!DOCTYPE html>',
    '<html lang="pt-BR">',
    '<body>',
    ...paragraphs,
    '</body>',
    '</html>',
  ].join('\n');
