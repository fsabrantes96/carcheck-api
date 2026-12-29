/** Um SMS pronto, para um número só. */
export interface OutgoingSms {
  /** Identifica o envio; não é dado pessoal. */
  id: string;
  /** 55 + DDD + número, só dígitos. */
  to: string;
  text: string;
}

/**
 * Porta de envio de SMS. Hoje só existe o envio simulado; o fornecedor real
 * entra aqui sem mudar quem usa.
 */
export interface SmsSender {
  /** Rejeita quando o SMS não foi aceito. */
  send(sms: OutgoingSms): Promise<void>;
}

/**
 * Token de injeção: `@Inject(SMS_SENDER) sender: SmsSender | null`. Null quando
 * SMS_PROVIDER=none.
 */
export const SMS_SENDER = Symbol('SMS_SENDER');
