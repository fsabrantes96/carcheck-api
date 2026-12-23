import { inspect } from 'node:util';
import nodemailer from 'nodemailer';
import { startSmtpServer } from '../../test/support/smtp-server.js';
import type { TestSmtpServer } from '../../test/support/smtp-server.js';
import type { OutgoingEmail } from './email-sender.js';
import { SmtpEmailSender } from './smtp-email-sender.js';

const FROM = 'CarCheck <nao-responda@carcheck.local>';

const email: OutgoingEmail = {
  id: '11111111-1111-4111-8111-111111111111',
  to: 'vendedor@x.com',
  subject: 'Assunto de teste',
  text: 'Texto de teste',
  html: '<p>Texto de teste</p>',
};

describe('SmtpEmailSender', () => {
  let server: TestSmtpServer | undefined;

  afterEach(async () => {
    vi.restoreAllMocks();
    await server?.close();
    server = undefined;
  });

  it('entrega a um destinatário só, com o remetente configurado, em texto e HTML', async () => {
    server = await startSmtpServer();
    const sender = new SmtpEmailSender({ url: server.url, from: FROM });

    await sender.send(email);

    expect(server.messages).toHaveLength(1);
    const [message] = server.messages;
    expect(message.from).toBe('nao-responda@carcheck.local');
    expect(message.to).toEqual(['vendedor@x.com']);
    expect(message.data).toContain(
      'From: CarCheck <nao-responda@carcheck.local>',
    );
    expect(message.data).toContain('To: vendedor@x.com');
    expect(message.data).toContain('Subject: Assunto de teste');
    expect(message.data).toContain('text/plain');
    expect(message.data).toContain('text/html');
    expect(message.data).not.toContain('Content-Disposition: attachment');
  });

  it('repetir o envio da mesma mensagem repete o Message-ID', async () => {
    server = await startSmtpServer();
    const sender = new SmtpEmailSender({ url: server.url, from: FROM });

    await sender.send(email);
    await sender.send(email);

    const ids = server.messages.map(
      (message) => /^Message-ID: (.+)$/im.exec(message.data)?.[1],
    );
    expect(ids).toEqual([
      `<${email.id}@carcheck.local>`,
      `<${email.id}@carcheck.local>`,
    ]);
  });

  it('não interpreta o destinatário como uma lista de endereços', async () => {
    server = await startSmtpServer();
    const sender = new SmtpEmailSender({ url: server.url, from: FROM });

    await sender
      .send({ ...email, to: 'a@x.com, b@x.com' })
      .catch(() => undefined);

    expect(server.messages.flatMap((message) => message.to)).not.toContain(
      'b@x.com',
    );
  });

  it('não conecta no construtor', async () => {
    server = await startSmtpServer();

    new SmtpEmailSender({ url: server.url, from: FROM });
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(server.connections()).toBe(0);
  });

  it('usa 10 segundos de limite e desliga o acesso a arquivo e a URL', () => {
    const create = vi.spyOn(nodemailer, 'createTransport');

    new SmtpEmailSender({ url: 'smtp://127.0.0.1:1025', from: FROM });

    expect(create).toHaveBeenCalledWith({
      url: 'smtp://127.0.0.1:1025',
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 10_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  });

  it('com requireTLS=true na URL, não envia a um servidor sem STARTTLS', async () => {
    server = await startSmtpServer();
    const sender = new SmtpEmailSender({
      url: `${server.url}?requireTLS=true`,
      from: FROM,
    });

    await expect(sender.send(email)).rejects.toMatchObject({ code: 'ETLS' });
    expect(server.messages).toHaveLength(0);
  });

  it('com requireTLS=false na URL, envia sem TLS', async () => {
    server = await startSmtpServer();
    const sender = new SmtpEmailSender({
      url: `${server.url}?requireTLS=false`,
      from: FROM,
    });

    await sender.send(email);

    expect(server.messages).toHaveLength(1);
  });

  it.each(['smtp://user:segredo@a%20b', 'smtp://user:segredo@1.2.3.999'])(
    'com a URL %j, que o nodemailer recusa, lança um erro fixo, sem a URL',
    (url) => {
      let thrown: unknown;
      try {
        new SmtpEmailSender({ url, from: FROM });
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(Error);
      expect((thrown as Error).message).toBe(
        'SMTP_URL recusada pela biblioteca de envio',
      );
      expect((thrown as Error).cause).toBeUndefined();
      expect(inspect(thrown, { depth: 10, showHidden: true })).not.toContain(
        'segredo',
      );
    },
  );

  it('desiste com ETIMEDOUT quando o servidor não responde', async () => {
    server = await startSmtpServer({ silent: true });
    const sender = new SmtpEmailSender({
      url: server.url,
      from: FROM,
      timeoutMs: 200,
    });

    await expect(sender.send(email)).rejects.toMatchObject({
      code: 'ETIMEDOUT',
    });
  });
});
