import { Module } from '@nestjs/common';
import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EMAIL_CONFIG, EmailConfigModule } from './email-config.js';
import type { EmailConfig } from './email-config.js';

export type SmsProvider = 'none' | 'simulated';

export interface SmsConfig {
  provider: SmsProvider;
}

/** Token de injeção: `@Inject(SMS_CONFIG) config: SmsConfig`. */
export const SMS_CONFIG = Symbol('SMS_CONFIG');

/**
 * Lê SMS_PROVIDER: ausente ou vazia é none. O simulated manda o SMS por
 * e-mail, por isso exige o envio ligado, e exige COOKIE_SECURE=false: é a
 * trava para ele nunca ir para a produção.
 */
export function parseSmsConfig(
  value: unknown,
  environment: { emailEnabled: boolean; cookieSecure: boolean },
): SmsConfig {
  const text = value ?? '';
  const provider =
    typeof text === 'string' ? text.trim().toLowerCase() : undefined;
  if (provider === '' || provider === 'none') return { provider: 'none' };
  if (provider !== 'simulated') {
    throw new Error(
      'SMS_PROVIDER deve ser none ou simulated (veja o .env.example).',
    );
  }
  if (!environment.emailEnabled) {
    throw new Error(
      'SMS_PROVIDER=simulated exige EMAIL_ENABLED=true: o SMS simulado sai por e-mail.',
    );
  }
  if (environment.cookieSecure) {
    throw new Error(
      'SMS_PROVIDER=simulated exige COOKIE_SECURE=false: o SMS simulado é só para desenvolvimento.',
    );
  }
  return { provider: 'simulated' };
}

const smsConfigProvider: Provider = {
  provide: SMS_CONFIG,
  inject: [ConfigService, EMAIL_CONFIG],
  useFactory: (config: ConfigService, email: EmailConfig): SmsConfig =>
    parseSmsConfig(config.get<unknown>('SMS_PROVIDER'), {
      emailEnabled: email.enabled,
      // Já convertida para boolean pelo validateEnv.
      cookieSecure: config.getOrThrow<boolean>('COOKIE_SECURE'),
    }),
};

@Module({
  imports: [EmailConfigModule],
  providers: [smsConfigProvider],
  exports: [SMS_CONFIG],
})
export class SmsConfigModule {}
