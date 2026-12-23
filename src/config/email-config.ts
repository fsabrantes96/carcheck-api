import { Module } from '@nestjs/common';
import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EmailEnv } from './env.validation.js';

/** Envio de e-mails: desligado, ou ligado com tudo o que o envio precisa. */
export type EmailConfig =
  | { enabled: false }
  | {
      enabled: true;
      /** Pode conter senha: nunca vai para log nem mensagem de erro. */
      smtpUrl: string;
      from: string;
      /** Sem barra no fim. */
      webBaseUrl: string;
    };

/** Token de injeção: `@Inject(EMAIL_CONFIG) config: EmailConfig`. */
export const EMAIL_CONFIG = Symbol('EMAIL_CONFIG');

const emailConfigProvider: Provider = {
  provide: EMAIL_CONFIG,
  inject: [ConfigService],
  useFactory: (config: ConfigService<EmailEnv, true>): EmailConfig => {
    if (!config.get('EMAIL_ENABLED', { infer: true })) {
      return { enabled: false };
    }
    // O validateEnv já exigiu as três com o envio ligado.
    return {
      enabled: true,
      smtpUrl: config.getOrThrow<string>('SMTP_URL'),
      from: config.getOrThrow<string>('EMAIL_FROM'),
      webBaseUrl: config.getOrThrow<string>('WEB_BASE_URL'),
    };
  },
};

@Module({
  providers: [emailConfigProvider],
  exports: [EMAIL_CONFIG],
})
export class EmailConfigModule {}
