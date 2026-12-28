import type { EmailSender } from '../email/email-sender.js';
import type { OutgoingSms, SmsSender } from './sms-sender.js';

/** Esqueleto. */
export class SimulatedSmsSender implements SmsSender {
  constructor(readonly email: EmailSender) {}

  send(_sms: OutgoingSms): Promise<void> {
    return Promise.resolve();
  }
}
