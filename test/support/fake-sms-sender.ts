import type { OutgoingSms, SmsSender } from '../../src/sms/sms-sender.js';

/**
 * SmsSender dos testes: guarda o que foi "enviado". `onSend` roda antes de
 * registrar; se rejeitar, o envio falhou.
 */
export class FakeSmsSender implements SmsSender {
  sent: OutgoingSms[] = [];
  onSend: ((sms: OutgoingSms) => Promise<void> | void) | undefined;

  async send(sms: OutgoingSms): Promise<void> {
    await this.onSend?.(sms);
    this.sent.push(sms);
  }

  reset(): void {
    this.sent = [];
    this.onSend = undefined;
  }
}
