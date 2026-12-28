import { Module } from '@nestjs/common';
import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Tamanho da PERSONAL_DATA_KEY, em bytes. */
const KEY_BYTES = 32;

/** A chave dos dados pessoais. Nunca vai para log nem mensagem de erro. */
export interface PersonalDataConfig {
  key: Buffer;
}

/** Token de injeção: `@Inject(PERSONAL_DATA_CONFIG) config: PersonalDataConfig`. */
export const PERSONAL_DATA_CONFIG = Symbol('PERSONAL_DATA_CONFIG');

/**
 * Lê PERSONAL_DATA_KEY: 32 bytes em base64 padrão, com o preenchimento.
 * Qualquer outra coisa impede a aplicação de subir. A mensagem não mostra o
 * valor recebido.
 */
export function parsePersonalDataKey(value: unknown): Buffer {
  if (typeof value === 'string') {
    const key = Buffer.from(value, 'base64');
    // O Buffer ignora o que não é base64: só vale o texto que ele reescreve
    // exatamente igual.
    if (key.length === KEY_BYTES && key.toString('base64') === value) {
      return key;
    }
  }
  throw new Error(
    `PERSONAL_DATA_KEY ausente ou inválida: use ${KEY_BYTES} bytes em base64 (veja o .env.example).`,
  );
}

const personalDataConfigProvider: Provider = {
  provide: PERSONAL_DATA_CONFIG,
  inject: [ConfigService],
  useFactory: (config: ConfigService): PersonalDataConfig => ({
    key: parsePersonalDataKey(config.get<unknown>('PERSONAL_DATA_KEY')),
  }),
};

@Module({
  providers: [personalDataConfigProvider],
  exports: [PERSONAL_DATA_CONFIG],
})
export class PersonalDataConfigModule {}
