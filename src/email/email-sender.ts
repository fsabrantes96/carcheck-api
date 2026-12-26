/** Um e-mail pronto, para um destinatário só. */
export interface OutgoingEmail {
  /**
   * Vira o Message-ID. Nos avisos, é o id da mensagem na fila; nos links da
   * conta, o id com a tentativa.
   */
  id: string;
  /** Um endereço, sem nome. */
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * Porta de envio. Hoje só existe o SMTP; outro provedor entra aqui sem mudar
 * quem usa.
 */
export interface EmailSender {
  /** Rejeita quando o e-mail não foi aceito pelo servidor. */
  send(email: OutgoingEmail): Promise<void>;
}

/** Token de injeção: `@Inject(EMAIL_SENDER) sender: EmailSender`. */
export const EMAIL_SENDER = Symbol('EMAIL_SENDER');
