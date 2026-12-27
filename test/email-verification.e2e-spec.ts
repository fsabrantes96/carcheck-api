import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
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
import {
  DEFAULT_PASSWORD,
  ERROR_KEYS,
  registerAndLogin,
} from './support/fixtures.js';
import type { TestUser } from './support/fixtures.js';
import {
  closeTestApp,
  createTestApp,
  resetDatabase,
} from './support/test-app.js';

const START = '2030-01-01T12:00:00.000Z';
const HOUR = 3_600_000;
const REQUEST = '/auth/email-verification/request';
const CONFIRM = '/auth/email-verification/confirm';

/** A confirmação de e-mail contra o banco de teste, com o EmailSender falso. */
describe('Confirmação de e-mail (e2e)', () => {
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

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });
  const register = () =>
    registerAndLogin(app, 'maria@x.com', 'Maria Silva', {
      emailVerified: false,
    });
  const run = () => dispatch.dispatchDue(clock.now());
  const askAgain = (user: TestUser) =>
    request(app.getHttpServer()).post(REQUEST).set(auth(user));
  const confirm = (token: string, user: TestUser) =>
    request(app.getHttpServer()).post(CONFIRM).set(auth(user)).send({ token });
  const after = (ms: number) => new Date(Date.parse(START) + ms);
  const sha256 = (text: string) =>
    createHash('sha256').update(text).digest('hex');

  /** Os links da fila, do mais antigo ao mais novo. */
  const links = () =>
    prisma.accountLink.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

  async function onlyLink() {
    const all = await links();
    expect(all).toHaveLength(1);
    return all[0];
  }

  const verified = async (user: TestUser): Promise<boolean> => {
    const res = await request(app.getHttpServer())
      .get('/auth/me')
      .set(auth(user))
      .expect(200);
    return (res.body as { emailVerified: boolean }).emailVerified;
  };

  /** O código que está no link do e-mail. */
  function tokenOf(email: OutgoingEmail | undefined): string {
    const match = /\/confirmar-email#codigo=([A-Za-z0-9_-]+)/.exec(
      email?.text ?? '',
    );
    expect(match).not.toBeNull();
    return match?.[1] ?? '';
  }

  /** Envia o que está na fila e devolve o código do último e-mail. */
  async function sendAndReadToken(): Promise<string> {
    await run();
    return tokenOf(sender.sent.at(-1));
  }

  const invalidLink = {
    statusCode: 400,
    code: 'LINK_INVALID',
    message: 'Este link não vale mais. Peça um novo.',
  };

  describe('cadastro e confirmação', () => {
    it('o cadastro põe um link na fila, ainda sem código', async () => {
      const user = await register();

      expect(await onlyLink()).toMatchObject({
        kind: 'EMAIL_VERIFICATION',
        userId: user.id,
        status: 'PENDING',
        attempts: 0,
        tokenHash: null,
        expiresAt: null,
        createdAt: clock.now(),
        nextAttemptAt: clock.now(),
      });
    });

    it('o e-mail sai para o endereço da conta, confirmar dá 204 e o /auth/me passa a true', async () => {
      const user = await register();
      expect(await verified(user)).toBe(false);

      await expect(run()).resolves.toBe(1);

      const link = await onlyLink();
      expect(sender.sent).toHaveLength(1);
      expect(sender.sent[0]).toMatchObject({
        id: `${link.id}-1`,
        to: 'maria@x.com',
        subject: 'Confirme o seu e-mail no CarCheck',
      });
      const token = tokenOf(sender.sent[0]);
      expect(sender.sent[0].text).toContain(
        `http://web.test/confirmar-email#codigo=${token}`,
      );

      const res = await confirm(token, user).expect(204);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await verified(user)).toBe(true);
      expect((await onlyLink()).usedAt).toEqual(clock.now());
      const saved = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(saved.emailVerifiedAt).toEqual(clock.now());
    });

    it('o banco guarda só o hash do código, com a validade de 24 horas', async () => {
      await register();

      const token = await sendAndReadToken();

      const link = await onlyLink();
      expect(link).toMatchObject({
        status: 'SENT',
        sentAt: clock.now(),
        tokenHash: sha256(token),
        expiresAt: after(24 * HOUR),
      });
      expect(JSON.stringify(link)).not.toContain(token);
      expect(JSON.stringify(link)).not.toContain('maria@x.com');
    });

    it('nem o log nem o lastError trazem o código ou o e-mail', async () => {
      await register();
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
        token = tokenOf(email);
        throw Object.assign(new Error(`550 maria@x.com recusou ${token}`), {
          responseCode: 550,
        });
      };

      await run();

      expect(token).not.toBe('');
      const link = await onlyLink();
      expect(link.lastError).toBe('SMTP_550');
      const text = logged.map(String).join('\n');
      expect(text).toContain(link.id);
      expect(text).toContain('EMAIL_VERIFICATION');
      expect(text).not.toContain(token);
      expect(text).not.toContain('maria@x.com');
    });

    it('confirmar duas vezes dá 204 nas duas', async () => {
      const user = await register();
      const token = await sendAndReadToken();

      await confirm(token, user).expect(204);
      const first = await onlyLink();
      clock.advanceHours(48);
      await confirm(token, user).expect(204);

      expect(await onlyLink()).toEqual(first);
    });

    it('um código inventado recebe 400 LINK_INVALID', async () => {
      const user = await register();
      await sendAndReadToken();

      const res = await confirm('codigo-inventado', user).expect(400);

      expect(res.body).toMatchObject(invalidLink);
      expect(Object.keys(res.body as object).sort()).toEqual(ERROR_KEYS);
    });

    it('1 ms antes de vencer o código ainda vale', async () => {
      const user = await register();
      const token = await sendAndReadToken();
      clock.advanceMs(24 * HOUR - 1);

      await confirm(token, user).expect(204);

      expect(await verified(user)).toBe(true);
    });

    it('no instante das 24 horas o código não vale mais', async () => {
      const user = await register();
      const token = await sendAndReadToken();
      clock.advanceMs(24 * HOUR);

      const res = await confirm(token, user).expect(400);

      expect(res.body).toMatchObject(invalidLink);
      expect(await verified(user)).toBe(false);
    });

    it('o código trocado por um mais novo recebe 400, e o novo vale', async () => {
      const user = await register();
      const old = await sendAndReadToken();
      clock.advanceMinutes(1);
      await askAgain(user).expect(204);
      const fresh = await sendAndReadToken();

      const res = await confirm(old, user).expect(400);
      expect(res.body).toMatchObject(invalidLink);
      await confirm(fresh, user).expect(204);
      expect(fresh).not.toBe(old);
    });

    it.each([
      ['sem o código', {}],
      ['com o código vazio', { token: '' }],
      ['com 129 caracteres', { token: 'a'.repeat(129) }],
      ['com um campo a mais', { token: 'a', email: 'maria@x.com' }],
    ])('confirmar %s recebe 400 VALIDATION_FAILED', async (_case, body) => {
      const user = await register();

      const res = await request(app.getHttpServer())
        .post(CONFIRM)
        .set(auth(user))
        .send(body)
        .expect(400);

      expect(res.body.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('a confirmação exige o login da conta', () => {
    const otherAccount = {
      statusCode: 403,
      code: 'LINK_FROM_ANOTHER_ACCOUNT',
      message: 'Este link é de outra conta. Entre com ela para confirmar.',
    };

    it('sem login recebe 401, e nada é gravado', async () => {
      await register();
      const token = await sendAndReadToken();

      const res = await request(app.getHttpServer())
        .post(CONFIRM)
        .send({ token })
        .expect(401);

      expect(res.body.code).toBe('UNAUTHENTICATED');
      expect((await onlyLink()).usedAt).toBeNull();
    });

    it.each([
      ['válido', 0, false],
      ['vencido', 24 * HOUR, false],
      ['de uma conta já confirmada', 0, true],
    ])(
      'logado em outra conta, o link %s recebe 403 sem gravar nada',
      async (_case, ageMs, confirmed) => {
        const owner = await register();
        const token = await sendAndReadToken();
        const other = await registerAndLogin(app, 'joao@x.com', undefined, {
          emailVerified: false,
        });
        if (confirmed) await confirm(token, owner).expect(204);
        clock.advanceMs(ageMs);
        const snapshot = async () => ({
          links: await links(),
          users: await prisma.user.findMany({ orderBy: { email: 'asc' } }),
        });
        const before = await snapshot();

        const res = await confirm(token, other).expect(403);

        expect(res.body).toMatchObject(otherAccount);
        expect(await snapshot()).toEqual(before);
      },
    );

    it('logado na conta dona do link, 204', async () => {
      const user = await register();
      await registerAndLogin(app, 'joao@x.com', undefined, {
        emailVerified: false,
      });
      await run();
      const mine = sender.sent.find((email) => email.to === 'maria@x.com');

      await confirm(tokenOf(mine), user).expect(204);

      expect(await verified(user)).toBe(true);
    });
  });

  describe('pedir de novo', () => {
    it('cria um link novo e revoga o anterior já enviado', async () => {
      const user = await register();
      await run();
      clock.advanceMinutes(1);

      const res = await askAgain(user).expect(204);

      expect(res.headers['cache-control']).toBe('no-store');
      const [first, second] = await links();
      expect(first).toMatchObject({ status: 'SENT', revokedAt: clock.now() });
      expect(second).toMatchObject({
        status: 'PENDING',
        attempts: 0,
        revokedAt: null,
        createdAt: clock.now(),
      });
    });

    it('o anterior ainda na fila vira SKIPPED', async () => {
      const user = await register();
      clock.advanceMinutes(1);
      await askAgain(user).expect(204);

      const [first] = await links();
      expect(first).toMatchObject({
        status: 'SKIPPED',
        revokedAt: clock.now(),
      });
      await expect(run()).resolves.toBe(1);
    });

    it('antes de 60 segundos recebe 429; com 60 segundos é aceito', async () => {
      const user = await register();
      clock.advanceMs(59_999);

      const res = await askAgain(user).expect(429);

      expect(res.body).toMatchObject({
        statusCode: 429,
        code: 'LINK_REQUEST_TOO_SOON',
        message:
          'Você acabou de pedir um link. Espere um minuto e tente de novo.',
      });
      expect(await links()).toHaveLength(1);
      clock.advanceMs(1);
      await askAgain(user).expect(204);
    });

    it('aceita 5 links em 24 horas, contando o do cadastro, e libera quando o primeiro sai da janela', async () => {
      const user = await register();
      for (let n = 0; n < 4; n++) {
        clock.advanceHours(1);
        await askAgain(user).expect(204);
      }
      clock.advanceHours(1);

      const res = await askAgain(user).expect(429);

      expect(res.body).toMatchObject({
        code: 'LINK_REQUEST_DAILY_LIMIT',
        message: 'Você já pediu links demais. Tente de novo mais tarde.',
      });
      clock.set(after(24 * HOUR - 1));
      await askAgain(user).expect(429);
      clock.set(after(24 * HOUR));
      await askAgain(user).expect(204);
      expect(await links()).toHaveLength(6);
    });

    it('com o e-mail já confirmado recebe 409', async () => {
      const user = await register();
      await confirm(await sendAndReadToken(), user).expect(204);
      clock.advanceMinutes(1);

      const res = await askAgain(user).expect(409);

      expect(res.body).toMatchObject({
        code: 'EMAIL_ALREADY_VERIFIED',
        message: 'Seu e-mail já está confirmado',
      });
      expect(await links()).toHaveLength(1);
    });

    it('sem login recebe 401', async () => {
      const res = await request(app.getHttpServer()).post(REQUEST).expect(401);

      expect(res.body.code).toBe('UNAUTHENTICATED');
    });

    it('com o token de uma conta que não existe mais recebe 401', async () => {
      const user = await register();
      await prisma.user.delete({ where: { id: user.id } });

      const res = await askAgain(user).expect(401);

      expect(res.body.message).toBe('Token inválido ou expirado');
    });
  });

  describe('concorrência', () => {
    it('dois pedidos simultâneos criam um link só, e o outro responde 429', async () => {
      const user = await register();
      clock.advanceMinutes(1);

      const responses = await Promise.all([askAgain(user), askAgain(user)]);

      expect(responses.map((res) => res.status).sort((a, b) => a - b)).toEqual([
        204, 429,
      ]);
      expect(await links()).toHaveLength(2);
    });

    it('duas confirmações simultâneas dão 204', async () => {
      const user = await register();
      const token = await sendAndReadToken();

      const responses = await Promise.all([
        confirm(token, user),
        confirm(token, user),
      ]);

      expect(responses.map((res) => res.status)).toEqual([204, 204]);
      expect(await verified(user)).toBe(true);
    });

    it('dois envios simultâneos não duplicam', async () => {
      await register();
      sender.onSend = () => new Promise((resolve) => setTimeout(resolve, 100));

      await Promise.all([run(), run()]);

      expect(sender.sent).toHaveLength(1);
    });
  });

  describe('envio', () => {
    const smtpDown = () =>
      Object.assign(new Error('tempo esgotado'), { code: 'ETIMEDOUT' });

    it('depois de uma falha tenta de novo com outro código, e só o último vale', async () => {
      const user = await register();
      let failed = '';
      sender.onSend = (email) => {
        failed = tokenOf(email);
        throw smtpDown();
      };
      await run();
      const link = await onlyLink();
      expect(link).toMatchObject({
        status: 'PENDING',
        attempts: 1,
        lastError: 'ETIMEDOUT',
        nextAttemptAt: after(60_000),
      });
      sender.onSend = undefined;
      clock.advanceMinutes(1);

      const token = await sendAndReadToken();

      expect(sender.sent[0].id).toBe(`${link.id}-2`);
      expect(token).not.toBe(failed);
      await confirm(failed, user).expect(400);
      await confirm(token, user).expect(204);
    });

    it('não marca SENT quando outra execução reservou o link durante o envio', async () => {
      await register();
      sender.onSend = async () => {
        await prisma.accountLink.updateMany({
          data: { attempts: { increment: 1 } },
        });
      };

      await run();

      expect(await onlyLink()).toMatchObject({
        status: 'PENDING',
        sentAt: null,
      });
    });

    it('grava o sentAt do link trocado enquanto o e-mail saía', async () => {
      await register();
      sender.onSend = async () => {
        await prisma.accountLink.updateMany({
          data: { status: 'SKIPPED', revokedAt: clock.now() },
        });
      };

      await run();

      expect(await onlyLink()).toMatchObject({
        status: 'SKIPPED',
        sentAt: clock.now(),
      });
    });

    it('desiste na quinta falha', async () => {
      await register();
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      sender.onSend = () => Promise.reject(smtpDown());

      for (const delay of [1, 5, 15, 60]) {
        await run();
        clock.advanceMinutes(delay);
      }
      await run();

      expect(await onlyLink()).toMatchObject({
        status: 'FAILED',
        attempts: 5,
        lastError: 'ETIMEDOUT',
      });
    });

    it('o código enviado tem os 43 caracteres de 32 bytes em base64url', async () => {
      await register();

      expect(await sendAndReadToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    });

    it('não tenta de novo antes da hora marcada', async () => {
      await register();
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      sender.onSend = () => Promise.reject(smtpDown());
      await run();
      sender.onSend = undefined;
      clock.advanceMs(59_999);

      await expect(run()).resolves.toBe(0);

      clock.advanceMs(1);
      await expect(run()).resolves.toBe(1);
    });

    it('espera 1, 5, 15 e 60 minutos entre as tentativas', async () => {
      await register();
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      sender.onSend = () => Promise.reject(smtpDown());

      for (const delay of [1, 5, 15, 60]) {
        await run();

        expect((await onlyLink()).nextAttemptAt).toEqual(
          new Date(clock.now().getTime() + delay * 60_000),
        );
        clock.advanceMinutes(delay);
      }
    });

    it('a reserva soma a tentativa e adia o link em 5 minutos antes de enviar', async () => {
      await register();
      const during: { attempts: number; nextAttemptAt: Date }[] = [];
      sender.onSend = async () => {
        during.push(await prisma.accountLink.findFirstOrThrow());
      };

      await run();

      expect(during).toMatchObject([
        { attempts: 1, nextAttemptAt: after(5 * 60_000) },
      ]);
    });

    it('um envio que começa durante outro não pega o link reservado', async () => {
      await register();
      const inner: number[] = [];
      sender.onSend = async () => {
        sender.onSend = undefined;
        inner.push(await run());
      };

      await expect(run()).resolves.toBe(1);

      expect(inner).toEqual([0]);
      expect(sender.sent).toHaveLength(1);
    });

    it('envia no máximo 20 links por execução', async () => {
      const user = await register();
      await prisma.accountLink.createMany({
        data: Array.from({ length: 20 }, () => ({
          kind: 'EMAIL_VERIFICATION' as const,
          userId: user.id,
          createdAt: clock.now(),
          nextAttemptAt: clock.now(),
        })),
      });

      await expect(run()).resolves.toBe(20);
      await expect(run()).resolves.toBe(1);
    });

    async function expectSkipped() {
      await expect(run()).resolves.toBe(0);

      expect(await onlyLink()).toMatchObject({
        status: 'SKIPPED',
        sentAt: null,
        tokenHash: null,
      });
      expect(sender.sent).toHaveLength(0);
    }

    it('o link trocado não sai', async () => {
      await register();
      await prisma.accountLink.updateMany({
        data: { revokedAt: clock.now() },
      });

      await expectSkipped();
    });

    it('o link de uma conta já confirmada não sai', async () => {
      const user = await register();
      await prisma.user.update({
        where: { id: user.id },
        data: { emailVerifiedAt: clock.now() },
      });

      await expectSkipped();
    });

    it('o link na fila há mais de 24 horas não sai', async () => {
      await register();
      clock.advanceMs(24 * HOUR + 1);

      await expectSkipped();
    });

    it('com exatamente 24 horas na fila ainda sai', async () => {
      await register();
      clock.advanceMs(24 * HOUR);

      await expect(run()).resolves.toBe(1);
    });
  });

  it('desfaz o cadastro quando a gravação do link falha', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    // Sobra de uma execução morta antes do finally: o TRUNCATE não a remove.
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "AccountLink" DROP CONSTRAINT IF EXISTS "AccountLink_teste_chk"',
    );
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "AccountLink" ADD CONSTRAINT "AccountLink_teste_chk" CHECK (false) NOT VALID',
    );
    try {
      const res = await request(app.getHttpServer())
        .post('/auth/register')
        .send({
          name: 'Maria',
          email: 'maria@x.com',
          password: DEFAULT_PASSWORD,
        });

      expect(res.status).toBe(500);
      expect(await prisma.user.count()).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe(
        'ALTER TABLE "AccountLink" DROP CONSTRAINT "AccountLink_teste_chk"',
      );
    }
  });
});

describe('Rate limit real da confirmação de e-mail (e2e)', () => {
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

  /** Os codes de seis chamadas seguidas. */
  async function codesOfSix(call: () => request.Test): Promise<unknown[]> {
    const codes: unknown[] = [];
    for (let n = 0; n < 6; n++) {
      codes.push((await call()).body.code);
    }
    return codes;
  }

  it('o request responde 429 na sexta chamada do mesmo IP', async () => {
    const user = await registerAndLogin(app, 'maria@x.com', undefined, {
      emailVerified: false,
    });

    const codes = await codesOfSix(() =>
      request(app.getHttpServer())
        .post(REQUEST)
        .set('Authorization', `Bearer ${user.token}`),
    );

    expect(codes).toEqual([
      ...Array<string>(5).fill('LINK_REQUEST_TOO_SOON'),
      'TOO_MANY_REQUESTS',
    ]);
  });

  it('o confirm responde 429 na sexta chamada do mesmo IP', async () => {
    const user = await registerAndLogin(app, 'maria@x.com', undefined, {
      emailVerified: false,
    });

    const codes = await codesOfSix(() =>
      request(app.getHttpServer())
        .post(CONFIRM)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ token: 'inventado' }),
    );

    expect(codes).toEqual([
      ...Array<string>(5).fill('LINK_INVALID'),
      'TOO_MANY_REQUESTS',
    ]);
  });
});
