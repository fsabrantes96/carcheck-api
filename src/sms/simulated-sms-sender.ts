import { escapeHtml } from '../email/email-common.js';
import type { EmailSender } from '../email/email-sender.js';
import type { OutgoingSms, SmsSender } from './sms-sender.js';

/**
 * SMS de desenvolvimento: sai como um e-mail para <número>@sms.invalid, que o
 * Mailpit mostra. O parseSmsConfig impede o uso em produção.
 */
export class SimulatedSmsSender implements SmsSender {
  constructor(private readonly email: EmailSender) {}

  send(sms: OutgoingSms): Promise<void> {
    return this.email.send({
      id: sms.id,
      to: `${sms.to}@sms.invalid`,
      subject: 'SMS simulado',
      text: sms.text,
      html: `<p>${escapeHtml(sms.text)}</p>`,
    });
  }
}
