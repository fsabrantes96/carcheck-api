import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';

/** Uma mensagem como o servidor a recebeu. */
export interface ReceivedMessage {
  from: string;
  to: string[];
  data: string;
}

export interface TestSmtpServer {
  url: string;
  messages: ReceivedMessage[];
  /** Quantas conexões já chegaram. */
  connections(): number;
  close(): Promise<void>;
}

/**
 * Servidor SMTP mínimo, só para os testes: sem TLS e sem autenticação. Com
 * `silent`, aceita a conexão e nunca responde.
 */
export async function startSmtpServer(
  options: { silent?: boolean } = {},
): Promise<TestSmtpServer> {
  const messages: ReceivedMessage[] = [];
  const sockets = new Set<Socket>();
  let connections = 0;

  const server = createServer((socket) => {
    connections += 1;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
    if (options.silent) return;

    let buffer = '';
    let from = '';
    let to: string[] = [];
    let data: string[] | undefined;
    const reply = (line: string) => socket.write(`${line}\r\n`);

    reply('220 localhost ESMTP');
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      let end = buffer.indexOf('\r\n');
      while (end >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        end = buffer.indexOf('\r\n');
        if (data) {
          if (line === '.') {
            messages.push({ from, to, data: data.join('\r\n') });
            data = undefined;
            to = [];
            reply('250 OK');
          } else {
            data.push(line);
          }
          continue;
        }
        const command = line.slice(0, 4).toUpperCase();
        const address = /<([^>]*)>/.exec(line)?.[1] ?? '';
        if (command === 'MAIL') from = address;
        if (command === 'RCPT') to.push(address);
        if (command === 'STAR') {
          reply('502 sem STARTTLS');
        } else if (command === 'DATA') {
          data = [];
          reply('354 fim com .');
        } else if (command === 'QUIT') {
          reply('221 tchau');
          socket.end();
        } else {
          reply('250 OK');
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `smtp://127.0.0.1:${port}`,
    messages,
    connections: () => connections,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
