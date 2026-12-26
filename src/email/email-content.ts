/** Assunto e corpo de um e-mail pronto, sem o destinatário. */
export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}
