import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AccountLinkDispatchService } from '../src/account-links/account-link-dispatch.service.js';
import { CLOCK } from '../src/common/clock/clock.js';
import { EMAIL_CONFIG } from '../src/config/email-config.js';
import { EMAIL_SENDER } from '../src/email/email-sender.js';
import type { OutgoingEmail } from '../src/email/email-sender.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { FakeClock } from './support/fake-clock.js';
import { FakeEmailSender } from './support/fake-email-sender.js';
import { DEFAULT_PASSWORD, registerAndLogin } from './support/fixtures.js';
import type { TestUser } from './support/fixtures.js';
import { sessionTokenFrom } from './support/session-token.js';
import {
  closeTestApp,
  createTestApp,
  resetDatabase,
} from './support/test-app.js';

const START = '2030-01-01T12:00:00.000Z';
const HOUR = 3_600_000;
const REQUEST = '/auth/password-reset/request';
const CONFIRM = '/auth/password-reset/confirm';
const EMAIL = 'maria@x.com';
const NEW_PASSWORD = 'senha-nova-98765';
const SUBJECT = 'Troque a sua senha no CarCheck';

const invalidLink = {
  statusCode: 400,
  code: 'LINK_INVALID',
  message: 'Este link não vale mais. Peça um novo.',
};

/** A senha esquecida contra o banco de teste, com o EmailSender falso. */
describe('Troca de senha por link (e2e)', () => {
  const clock = new FakeClock();
  const sender = new FakeEmailSender();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let dispatch: AccountLinkDispatchService;

  beforeAll(async () => {
    app = await createTestApp({
      configure: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(EMAIL_SENDER)
          .useValue(sender)
          .overrideProvider(EMAIL_CONFIG)
          .useValue({
            enabled: true,
            smtpUrl: 'smtp://nao-usado.invalid',
            from: 'CarCheck <nao-responda@carcheck.local>',
            webBaseUrl: 'http://web.test',
          }),
    });
    prisma = app.get(PrismaService);
    dispatch = app.get(AccountLinkDispatchService);
  });

  beforeEach(async () => {
    clock.set(START);
    sender.reset();
    await resetDatabase(app);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  const server = () => request(app.getHttpServer());
  const register = (email = EMAIL) =>
    registerAndLogin(app, email, undefined, { emailVerified: false });
  const run = () => dispatch.dispatchDue(clock.now());
  const ask = (email = EMAIL) => server().post(REQUEST).send({ email });
  const reset = (token: string, password = NEW_PASSWORD) =>
    server().post(CONFIRM).send({ token, password });
  const login = (password: string, email = EMAIL) =>
    server().post('/auth/login').send({ email, password });
  const me = (token: string) =>
    server().get('/auth/me').set('Authorization', `Bearer ${token}`);
  const after = (ms: number) => new Date(Date.parse(START) + ms);
  const userByEmail = (email = EMAIL) =>
    prisma.user.findUniqueOrThrow({ where: { email } });

  /** Os links de senha, do mais antigo ao mais novo. */
  const passwordLinks = () =>
    prisma.accountLink.findMany({
      where: { kind: 'PASSWORD_RESET' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

  const passwordEmails = () =>
    sender.sent.filter((email) => email.subject === SUBJECT);

  /** O código que está no link do e-mail. */
  function tokenOf(
    email: OutgoingEmail | undefined,
    path = 'nova-senha',
  ): string {
    const match = new RegExp(`/${path}#codigo=([A-Za-z0-9_-]+)`).exec(
      email?.text ?? '',
    );
    expect(match).not.toBeNull();
    return match?.[1] ?? '';
  }

  /** Envia a fila e devolve o código do último e-mail de senha. */
  async function sendAndReadToken(): Promise<string> {
    await run();
    return tokenOf(passwordEmails().at(-1));
  }

  async function requestToken(email = EMAIL): Promise<string> {
    await ask(email).expect(204);
    return sendAndReadToken();
  }

  describe('ponta a ponta', () => {
    it('pede, recebe, troca: a senha antiga dá 401 e a nova entra', async () => {
      const user = await register();

      const asked = await ask('  Maria@X.com ').expect(204);
      expect(asked.text).toBe('');
      expect(asked.headers['cache-control']).toBe('no-store');
      const token = await sendAndReadToken();

      expect(passwordEmails()).toHaveLength(1);
      expect(passwordEmails()[0]).toMatchObject({ to: EMAIL });
      expect(passwordEmails()[0].text).toContain(
        `http://web.test/nova-senha#codigo=${token}`,
      );
      const res = await reset(token).expect(204);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['set-cookie']).toBeUndefined();
      await login(DEFAULT_PASSWORD).expect(401);
      await login(NEW_PASSWORD).expect(200);
      const saved = await userByEmail();
      expect(saved.id).toBe(user.id);
      expect(saved.sessionVersion).toBe(1);
      expect((await passwordLinks())[0]).toMatchObject({
        usedAt: clock.now(),
        expiresAt: after(HOUR),
        tokenHash: createHash('sha256').update(token).digest('hex'),
      });
    });
  });

  describe('logins abertos', () => {
    it('caem os dois, por Bearer e por cookie; um login novo funciona e o de outra conta não cai', async () => {
      const first = await register();
      const second = sessionTokenFrom(
        await login(DEFAULT_PASSWORD).expect(200),
      );
      const other = await register('joao@x.com');
      const byCookie = () =>
        server()
          .get('/auth/me')
          .set('Cookie', `__Host-carcheck_session=${second}`);
      await me(first.token).expect(200);
      await byCookie().expect(200);

      await reset(await requestToken()).expect(204);

      const bearer = await me(first.token).expect(401);
      const cookie = await byCookie().expect(401);
      for (const res of [bearer, cookie]) {
        expect(res.body).toMatchObject({
          code: 'UNAUTHENTICATED',
          message: 'Token inválido ou expirado',
        });
      }
      const fresh = sessionTokenFrom(await login(NEW_PASSWORD).expect(200));
      await me(fresh).expect(200);
      await me(other.token).expect(200);
    });

    it('um token sem ver vale antes da troca e cai depois dela', async () => {
      const user = await register();
      const legacy = app.get(JwtService).sign({ sub: user.id, email: EMAIL });
      await me(legacy).expect(200);

      await reset(await requestToken()).expect(204);

      await me(legacy).expect(401);
    });

    it('quem criou a conta com o e-mail de outra pessoa perde o login quando ela troca a senha', async () => {
      const intruder = await register();

      await reset(await requestToken()).expect(204);

      await me(intruder.token).expect(401);
      await login(DEFAULT_PASSWORD).expect(401);
      await login(NEW_PASSWORD).expect(200);
    });
  });

  describe('o pedido não revela se a conta existe', () => {
    it('e-mail sem conta recebe 204, sem link e sem e-mail', async () => {
      await ask('ninguem@x.com').expect(204);

      expect(await prisma.accountLink.count()).toBe(0);
      await expect(run()).resolves.toBe(0);
    });

    it('com e sem conta, o status, o corpo e os headers são os mesmos', async () => {
      await register();
      const comparable = (res: request.Response) => ({
        status: res.status,
        text: res.text,
        headers: Object.fromEntries(
          Object.entries(res.headers).filter(
            ([name]) => name !== 'date' && !name.startsWith('x-ratelimit'),
          ),
        ),
      });

      const known = await ask(EMAIL);
      const unknown = await ask('ninguem@x.com');

      expect(known.status).toBe(204);
      expect(comparable(unknown)).toEqual(comparable(known));
    });

    it.each([
      ['sem o e-mail', {}],
      ['com um e-mail inválido', { email: 'maria' }],
      ['com um campo a mais', { email: EMAIL, password: NEW_PASSWORD }],
    ])('pedir %s recebe 400 VALIDATION_FAILED', async (_case, body) => {
      const res = await server().post(REQUEST).send(body).expect(400);

      expect(res.body.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('limites por conta', () => {
    it('antes de 60 segundos responde 204 sem link novo; com 60 segundos cria', async () => {
      await register();
      await ask().expect(204);
      clock.advanceMs(59_999);

      await ask().expect(204);
      expect(await passwordLinks()).toHaveLength(1);

      clock.advanceMs(1);
      await ask().expect(204);
      expect(await passwordLinks()).toHaveLength(2);
    });

    it('com 5 em 24 horas responde 204 sem link novo, até o primeiro sair da janela', async () => {
      await register();
      for (let n = 0; n < 5; n++) {
        await ask().expect(204);
        clock.advanceHours(1);
      }

      await ask().expect(204);
      clock.set(after(24 * HOUR - 1));
      await ask().expect(204);
      expect(await passwordLinks()).toHaveLength(5);

      clock.set(after(24 * HOUR));
      await ask().expect(204);
      expect(await passwordLinks()).toHaveLength(6);
    });

    it('o link de confirmação do cadastro não conta para o pedido de senha', async () => {
      await register();

      await ask().expect(204);

      expect(await passwordLinks()).toHaveLength(1);
    });

    it('5 links de senha não impedem um pedido de confirmação', async () => {
      const user = await register();
      for (let n = 0; n < 5; n++) {
        await ask().expect(204);
        clock.advanceMinutes(1);
      }

      await server()
        .post('/auth/email-verification/request')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(204);
      expect(await passwordLinks()).toHaveLength(5);
    });

    it('dois pedidos simultâneos criam um link só', async () => {
      await register();

      const responses = await Promise.all([ask(), ask()]);

      expect(responses.map((res) => res.status)).toEqual([204, 204]);
      expect(await passwordLinks()).toHaveLength(1);
    });
  });

  describe('o link', () => {
    it('pedir de novo não invalida o anterior', async () => {
      await register();
      const first = await requestToken();
      clock.advanceMinutes(1);
      const second = await requestToken();

      expect(second).not.toBe(first);
      expect((await passwordLinks()).map((link) => link.revokedAt)).toEqual([
        null,
        null,
      ]);
      await reset(first).expect(204);
    });

    it('trocar a senha invalida os outros, inclusive o que está na fila', async () => {
      await register();
      const first = await requestToken();
      clock.advanceMinutes(1);
      const second = await requestToken();
      clock.advanceMinutes(1);
      await ask().expect(204);

      await reset(second).expect(204);

      const [old, used, queued] = await passwordLinks();
      expect(old).toMatchObject({ status: 'SENT', revokedAt: clock.now() });
      expect(used).toMatchObject({ usedAt: clock.now(), revokedAt: null });
      expect(queued).toMatchObject({
        status: 'SKIPPED',
        revokedAt: clock.now(),
      });
      expect((await reset(first).expect(400)).body).toMatchObject(invalidLink);
      await run();
      expect(passwordEmails()).toHaveLength(2);
    });

    it('1 ms antes de 1 hora ainda vale', async () => {
      await register();
      const token = await requestToken();
      clock.advanceMs(HOUR - 1);

      await reset(token).expect(204);
    });

    it('no instante de 1 hora não vale mais', async () => {
      await register();
      const token = await requestToken();
      clock.advanceMs(HOUR);

      const res = await reset(token).expect(400);

      expect(res.body).toMatchObject(invalidLink);
      await login(DEFAULT_PASSWORD).expect(200);
    });

    it('código inventado e código usado recebem 400 LINK_INVALID', async () => {
      await register();
      const token = await requestToken();

      expect((await reset('inventado').expect(400)).body).toMatchObject(
        invalidLink,
      );
      await reset(token).expect(204);
      expect((await reset(token).expect(400)).body).toMatchObject(invalidLink);
    });

    it('o código de confirmação não troca a senha', async () => {
      await register();
      await run();
      const verification = tokenOf(sender.sent[0], 'confirmar-email');

      const res = await reset(verification).expect(400);

      expect(res.body).toMatchObject(invalidLink);
      await login(DEFAULT_PASSWORD).expect(200);
    });

    it('o código de senha não confirma o e-mail', async () => {
      const user = await register();
      const token = await requestToken();

      const res = await server()
        .post('/auth/email-verification/confirm')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ token })
        .expect(400);

      expect(res.body).toMatchObject(invalidLink);
      expect((await userByEmail()).emailVerifiedAt).toBeNull();
    });

    it('duas trocas simultâneas com o mesmo código dão 204 e 400', async () => {
      await register();
      const token = await requestToken();

      const responses = await Promise.all([reset(token), reset(token)]);

      expect(responses.map((res) => res.status).sort((a, b) => a - b)).toEqual([
        204, 400,
      ]);
      expect((await userByEmail()).sessionVersion).toBe(1);
    });

    it.each([
      ['curta demais', '1234567'],
      ['longa demais', 'a'.repeat(73)],
      ['acima de 72 bytes', 'é'.repeat(37)],
    ])(
      'senha %s recebe 400 VALIDATION_FAILED, e o link continua valendo',
      async (_case, password) => {
        await register();
        const token = await requestToken();

        const res = await reset(token, password).expect(400);

        expect(res.body.code).toBe('VALIDATION_FAILED');
        await reset(token).expect(204);
      },
    );
  });

  describe('confirmação do e-mail pela troca', () => {
    it('confirma o e-mail de uma conta sem confirmação', async () => {
      await register();
      const token = await requestToken();
      clock.advanceMinutes(5);

      await reset(token).expect(204);

      expect((await userByEmail()).emailVerifiedAt).toEqual(clock.now());
    });

    it('não muda a data de uma conta já confirmada, que também recebe o link', async () => {
      await register();
      const verifiedAt = new Date('2029-12-01T00:00:00.000Z');
      await prisma.user.update({
        where: { email: EMAIL },
        data: { emailVerifiedAt: verifiedAt },
      });

      await reset(await requestToken()).expect(204);

      expect((await userByEmail()).emailVerifiedAt).toEqual(verifiedAt);
    });
  });

  describe('aviso de senha trocada', () => {
    const notices = () =>
      prisma.emailMessage.findMany({
        where: { kind: 'PASSWORD_CHANGED' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          userId: true,
          appointmentId: true,
          status: true,
          attempts: true,
          createdAt: true,
          nextAttemptAt: true,
        },
      });
    const notice = (userId: string) => ({
      userId,
      appointmentId: null,
      status: 'PENDING',
      attempts: 0,
      createdAt: clock.now(),
      nextAttemptAt: clock.now(),
    });

    it('a troca põe um aviso na fila para a conta que trocou', async () => {
      const user = await register();
      await register('joao@x.com');
      const token = await requestToken();
      clock.advanceMinutes(5);

      await reset(token).expect(204);

      expect(await notices()).toEqual([notice(user.id)]);
    });

    it('código inventado e senha fora das regras não põem aviso', async () => {
      await register();
      const token = await requestToken();

      await reset('inventado').expect(400);
      await reset(token, '1234567').expect(400);

      expect(await notices()).toEqual([]);
    });

    it('um código já usado não põe outro aviso', async () => {
      await register();
      const token = await requestToken();
      await reset(token).expect(204);

      await reset(token).expect(400);

      expect(await notices()).toHaveLength(1);
    });

    it('duas trocas seguidas geram dois avisos', async () => {
      const user = await register();
      await reset(await requestToken()).expect(204);
      const first = notice(user.id);
      clock.advanceMinutes(1);

      await reset(await requestToken()).expect(204);

      expect(await notices()).toEqual([first, notice(user.id)]);
    });

    it('duas trocas simultâneas com o mesmo código geram um aviso só', async () => {
      await register();
      const token = await requestToken();

      await Promise.all([reset(token), reset(token)]);

      expect(await notices()).toHaveLength(1);
    });

    describe('quando a gravação da fila falha no banco', () => {
      afterEach(async () => {
        await prisma.$executeRawUnsafe(
          `DROP TRIGGER IF EXISTS e2e_fail_email ON "EmailMessage"`,
        );
        await prisma.$executeRawUnsafe(
          `DROP FUNCTION IF EXISTS e2e_fail_email()`,
        );
      });

      it('a senha antiga continua valendo e o mesmo link funciona depois', async () => {
        await register();
        const token = await requestToken();
        const before = await userByEmail();
        await prisma.$executeRawUnsafe(
          `CREATE OR REPLACE FUNCTION e2e_fail_email() RETURNS trigger LANGUAGE plpgsql
           AS $$ BEGIN RAISE EXCEPTION 'falha proposital da fila'; END $$`,
        );
        await prisma.$executeRawUnsafe(
          `CREATE TRIGGER e2e_fail_email BEFORE INSERT ON "EmailMessage"
           FOR EACH ROW EXECUTE FUNCTION e2e_fail_email()`,
        );

        await reset(token).expect(500);

        expect(await userByEmail()).toEqual(before);
        expect((await passwordLinks())[0].usedAt).toBeNull();
        await login(DEFAULT_PASSWORD).expect(200);
        await prisma.$executeRawUnsafe(
          `DROP TRIGGER e2e_fail_email ON "EmailMessage"`,
        );
        await reset(token).expect(204);
        await login(NEW_PASSWORD).expect(200);
        expect(await notices()).toHaveLength(1);
      });
    });
  });

  describe('envio', () => {
    it('o link na fila há mais de 1 hora vira SKIPPED', async () => {
      await register();
      await ask().expect(204);
      clock.advanceMs(HOUR + 1);

      await run();

      expect(passwordEmails()).toHaveLength(0);
      expect(await passwordLinks()).toMatchObject([
        { status: 'SKIPPED', sentAt: null, tokenHash: null },
      ]);
    });

    it('um link usado depois de uma falha de envio não sai de novo', async () => {
      await register();
      await ask().expect(204);
      // A mensagem chega, mas a resposta do servidor se perde.
      let token = '';
      sender.onSend = (email) => {
        if (email.subject === SUBJECT) token = tokenOf(email);
        throw new Error('resposta perdida');
      };
      await run();
      await reset(token).expect(204);
      sender.onSend = undefined;
      clock.advanceMinutes(1);

      await run();

      expect(passwordEmails()).toHaveLength(0);
      expect(await passwordLinks()).toMatchObject([
        {
          status: 'SKIPPED',
          tokenHash: createHash('sha256').update(token).digest('hex'),
        },
      ]);
    });

    it('nem o log nem o lastError trazem o e-mail, a senha ou o código', async () => {
      await register();
      await ask().expect(204);
      const logged: unknown[] = [];
      for (const level of ['log', 'warn', 'error', 'debug'] as const) {
        vi.spyOn(Logger.prototype, level).mockImplementation(
          (...args: unknown[]) => {
            logged.push(...args);
          },
        );
      }
      let token = '';
      sender.onSend = (email) => {
        if (email.subject === SUBJECT) token = tokenOf(email);
        throw Object.assign(new Error(`550 ${EMAIL} recusou ${token}`), {
          responseCode: 550,
        });
      };

      await run();
      await reset(token, NEW_PASSWORD).expect(204);

      expect(token).not.toBe('');
      const [link] = await passwordLinks();
      expect(link.lastError).toBe('SMTP_550');
      const text = logged.map(String).join('\n');
      expect(text).toContain(link.id);
      for (const secret of [token, EMAIL, NEW_PASSWORD]) {
        expect(text).not.toContain(secret);
      }
    });
  });
});

describe('Rate limit real da troca de senha (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp({ realThrottler: true });
  });

  beforeEach(async () => {
    await resetDatabase(app);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  async function statusesOfSix(path: string, body: object): Promise<number[]> {
    const statuses: number[] = [];
    for (let n = 0; n < 6; n++) {
      statuses.push(
        (await request(app.getHttpServer()).post(path).send(body)).status,
      );
    }
    return statuses;
  }

  it('o request responde 429 na sexta chamada do mesmo IP', async () => {
    const user: TestUser = await registerAndLogin(app, EMAIL);

    expect(await statusesOfSix(REQUEST, { email: user.email })).toEqual([
      204, 204, 204, 204, 204, 429,
    ]);
  });

  it('o confirm responde 429 na sexta chamada do mesmo IP', async () => {
    expect(
      await statusesOfSix(CONFIRM, {
        token: 'inventado',
        password: NEW_PASSWORD,
      }),
    ).toEqual([400, 400, 400, 400, 400, 429]);
  });
});
