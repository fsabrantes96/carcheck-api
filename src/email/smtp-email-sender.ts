import nodemailer from 'nodemailer';
import type { EmailSender, OutgoingEmail } from './email-sender.js';

/** Limite de conexão, de saudação e de inatividade do socket. */
const SMTP_TIMEOUT_MS = 10_000;

export interface SmtpEmailSenderOptions {
  url: string;
  from: string;
  /** Só os testes mudam. */
  timeoutMs?: number;
}

/**
 * Envio por SMTP. O construtor não conecta: cada envio abre a própria conexão.
 */
export class SmtpEmailSender implements EmailSender {
  private readonly transport;
  private readonly from: string;
  /** Domínio do remetente, usado no Message-ID. */
  private readonly domain: string;

  constructor({
    url,
    from,
    timeoutMs = SMTP_TIMEOUT_MS,
  }: SmtpEmailSenderOptions) {
    this.from = from;
    this.domain = from.slice(from.lastIndexOf('@') + 1).replace('>', '');
    this.transport = nodemailer.createTransport({
      url,
      connectionTimeout: timeoutMs,
      greetingTimeout: timeoutMs,
      socketTimeout: timeoutMs,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }

  async send({ id, to, subject, text, html }: OutgoingEmail): Promise<void> {
    await this.transport.sendMail({
      from: this.from,
      // Como objeto, o endereço nunca é lido como uma lista.
      to: { name: '', address: to },
      subject,
      text,
      html,
      // Estável: uma repetição do mesmo aviso é reconhecível.
      messageId: `<${id}@${this.domain}>`,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }
}
