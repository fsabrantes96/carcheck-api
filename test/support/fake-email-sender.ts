import type {
  EmailSender,
  OutgoingEmail,
} from '../../src/email/email-sender.js';

/**
 * EmailSender dos testes: guarda o que foi "enviado". `onSend` roda antes de
 * registrar; se rejeitar, o envio falhou.
 */
export class FakeEmailSender implements EmailSender {
  sent: OutgoingEmail[] = [];
  onSend: ((email: OutgoingEmail) => Promise<void> | void) | undefined;

  async send(email: OutgoingEmail): Promise<void> {
    await this.onSend?.(email);
    this.sent.push(email);
  }

  reset(): void {
    this.sent = [];
    this.onSend = undefined;
  }
}
