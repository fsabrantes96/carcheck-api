import { Module } from '@nestjs/common';
import { EMAIL_CONFIG, EmailConfigModule } from '../config/email-config.js';
import type { EmailConfig } from '../config/email-config.js';
import { EmailDispatchService } from './email-dispatch.service.js';
import { EMAIL_SENDER } from './email-sender.js';
import type { EmailSender } from './email-sender.js';
import { SmtpEmailSender } from './smtp-email-sender.js';

/** Com o envio desligado nada chama o sender; se chamar, é erro. */
const disabledSender: EmailSender = {
  send: () => Promise.reject(new Error('Envio de e-mails desligado')),
};

/**
 * Serviço de envio, sempre carregado (os testes o chamam direto). O cron que o
 * executa fica no JobsModule, que só entra com JOBS_ENABLED=true.
 */
@Module({
  imports: [EmailConfigModule],
  providers: [
    {
      provide: EMAIL_SENDER,
      inject: [EMAIL_CONFIG],
      useFactory: (config: EmailConfig): EmailSender =>
        config.enabled
          ? new SmtpEmailSender({ url: config.smtpUrl, from: config.from })
          : disabledSender,
    },
    EmailDispatchService,
  ],
  // O envio dos links da conta usa o mesmo sender e a mesma configuração.
  exports: [EmailDispatchService, EMAIL_SENDER, EmailConfigModule],
})
export class EmailModule {}
