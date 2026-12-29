import { Logger } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { CLOCK } from '../src/common/clock/clock.js';
import { PersonalDataCrypto } from '../src/personal-data/personal-data-crypto.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SMS_SENDER } from '../src/sms/sms-sender.js';
import type { OutgoingSms } from '../src/sms/sms-sender.js';
import { FakeClock } from './support/fake-clock.js';
import { FakeSmsSender } from './support/fake-sms-sender.js';
import {
  ERROR_KEYS,
  registerAndLogin,
  VALIDATION_ERROR_KEYS,
} from './support/fixtures.js';
import type { TestUser } from './support/fixtures.js';
import {
  closeTestApp,
  createTestApp,
  resetDatabase,
} from './support/test-app.js';

const REQUEST = '/auth/phone/request';
const CONFIRM = '/auth/phone/confirm';
const PATH = '/auth/phone';
const START = '2030-01-01T12:00:00.000Z';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Celulares fictícios. */
const PHONE = '15999991234';
const STORED = '5515999991234';
const MASKED = '(15) *****-1234';
const OTHER_PHONE = '11988887777';
const OTHER_MASKED = '(11) *****-7777';

const ALREADY_CONFIRMED = {
  statusCode: 409,
  code: 'PHONE_ALREADY_CONFIRMED',
  message: 'Este celular já está confirmado.',
};
const TOO_SOON = {
  statusCode: 429,
  code: 'PHONE_CODE_TOO_SOON',
  message: 'Você acabou de pedir um código. Espere um minuto e tente de novo.',
};
const DAILY_LIMIT = {
  statusCode: 429,
  code: 'PHONE_CODE_DAILY_LIMIT',
  message: 'Você já pediu códigos demais. Tente de novo mais tarde.',
};
const EXPIRED = {
  statusCode: 400,
  code: 'PHONE_CODE_EXPIRED',
  message: 'Este código não vale mais. Peça um novo.',
};
const INVALID = {
  statusCode: 400,
  code: 'PHONE_CODE_INVALID',
  message: 'Código errado. Confira e tente de novo.',
};
const REGISTERED = {
  statusCode: 409,
  code: 'PHONE_ALREADY_REGISTERED',
  message: 'Este celular já está em uso em outra conta.',
};
const SEND_FAILED = {
  statusCode: 503,
  code: 'SMS_SEND_FAILED',
  message: 'Não foi possível enviar o SMS agora. Tente de novo em instantes.',
};

/** Outro código de 6 dígitos, diferente do recebido. */
const wrong = (code: string) =>
  String((Number(code) + 1) % 1_000_000).padStart(6, '0');

/** Nem o celular nem o código podem estar no texto. */
function expectNoSecrets(text: string, code?: string): void {
  expect(text).not.toContain(PHONE);
  expect(text).not.toContain(PHONE.slice(2));
  expect(text).not.toContain('99999-1234');
  if (code) expect(text).not.toContain(code);
}

/** Junta o que foi escrito no stdout e no stderr. */
function captureOutput(): string[] {
  const written: string[] = [];
  const capture = (chunk: unknown) => {
    written.push(String(chunk));
    return true;
  };
  vi.spyOn(process.stdout, 'write').mockImplementation(capture);
  vi.spyOn(process.stderr, 'write').mockImplementation(capture);
  return written;
}

describe('Celular (e2e)', () => {
  const clock = new FakeClock();
  const sms = new FakeSmsSender();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let user: TestUser;

  beforeAll(async () => {
    app = await createTestApp({
      configure: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(SMS_SENDER)
          .useValue(sms),
    });
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    clock.set(START);
    sms.reset();
    await resetDatabase(app);
    user = await registerAndLogin(app, 'maria@x.com', 'Maria', {
      accountComplete: false,
    });
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  const server = () => request(app.getHttpServer());
  const auth = (who: TestUser) => ({ Authorization: `Bearer ${who.token}` });
  const ask = (who: TestUser, phone: unknown = PHONE) =>
    server().post(REQUEST).set(auth(who)).send({ phone });
  const confirm = (who: TestUser, code: unknown) =>
    server().post(CONFIRM).set(auth(who)).send({ code });
  const read = (who: TestUser) => server().get(PATH).set(auth(who));
  const account = (n: number) =>
    registerAndLogin(app, `conta${n}@x.com`, `Conta ${n}`, {
      accountComplete: false,
    });

  /** O código do último SMS enviado. */
  function lastCode(): string {
    const match = /\d{6}/.exec(sms.sent.at(-1)?.text ?? '');
    expect(match).not.toBeNull();
    return match?.[0] ?? '';
  }

  /** Pede o código e devolve o que chegou por SMS. */
  async function codeFor(who: TestUser, phone = PHONE): Promise<string> {
    await ask(who, phone).expect(204);
    return lastCode();
  }

  async function confirmed(who: TestUser, phone = PHONE): Promise<void> {
    await confirm(who, await codeFor(who, phone)).expect(200);
    clock.advanceMs(MINUTE);
  }

  const codes = (who: TestUser) =>
    prisma.phoneCode.findMany({
      where: { userId: who.id },
      orderBy: { createdAt: 'asc' },
    });
  const latest = async (who: TestUser) => (await codes(who)).at(-1);

  describe('acesso', () => {
    it.each([
      ['post', REQUEST],
      ['post', CONFIRM],
      ['get', PATH],
    ] as const)('%s %s sem login responde 401', async (method, path) => {
      const res = await server()[method](path).expect(401);

      expect(res.body.code).toBe('UNAUTHENTICATED');
    });

    it('sem o e-mail confirmado, o pedido dá 403, sem SMS nem linha', async () => {
      const unconfirmed = await registerAndLogin(app, 'nova@x.com', 'Nina', {
        emailVerified: false,
      });

      const res = await ask(unconfirmed).expect(403);

      expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
      expect(sms.sent).toEqual([]);
      expect(await prisma.phoneCode.count()).toBe(0);
    });

    it('sem o e-mail confirmado, o GET responde null', async () => {
      const unconfirmed = await registerAndLogin(app, 'nova@x.com', 'Nina', {
        emailVerified: false,
      });

      const res = await read(unconfirmed).expect(200);

      expect(res.body).toEqual({ phoneMasked: null });
    });
  });

  describe('pedir o código', () => {
    it('responde 204, sem cache, e manda um SMS só', async () => {
      const res = await ask(user, '(15) 99999-1234').expect(204);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.text).toBe('');
      const [row] = await codes(user);
      expect(sms.sent).toEqual([
        {
          id: row.id,
          to: STORED,
          text: `CarCheck: ${lastCode()} é o seu código. Vale por 10 minutos. Não passe para ninguém.`,
        },
      ]);
    });

    it('grava o código com as horas do CLOCK, válido por 10 minutos', async () => {
      await ask(user).expect(204);

      expect(await latest(user)).toMatchObject({
        attempts: 0,
        createdAt: new Date(START),
        expiresAt: new Date('2030-01-01T12:10:00.000Z'),
        usedAt: null,
        revokedAt: null,
      });
    });

    it('não grava o celular confirmado antes da confirmação', async () => {
      await ask(user).expect(204);

      expect(await prisma.accountPhone.count()).toBe(0);
      expect((await read(user)).body).toEqual({ phoneMasked: null });
    });

    it.each([
      ['um telefone fixo', '1533331234'],
      ['um número em vez de texto', 15999991234],
      ['nada', undefined],
    ])('com %s responde 400 "Celular inválido"', async (_case, phone) => {
      const res = await server()
        .post(REQUEST)
        .set(auth(user))
        .send({ phone })
        .expect(400);

      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.errors).toEqual(['Celular inválido']);
      expect(Object.keys(res.body).sort()).toEqual(VALIDATION_ERROR_KEYS);
      expect(sms.sent).toEqual([]);
    });

    it('o mesmo celular já confirmado dá 409, sem SMS', async () => {
      await confirmed(user);
      sms.reset();

      const res = await ask(user, '+55 15 99999-1234').expect(409);

      expect(res.body).toMatchObject(ALREADY_CONFIRMED);
      expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
      expectNoSecrets(res.text);
      expect(sms.sent).toEqual([]);
    });

    it('o celular confirmado em outra conta responde 204 e envia o código', async () => {
      await confirmed(user);
      sms.reset();

      await ask(await account(1)).expect(204);

      expect(sms.sent.map((message) => message.to)).toEqual([STORED]);
    });

    it('um pedido novo invalida o código anterior', async () => {
      const first = await codeFor(user);
      clock.advanceMs(MINUTE);
      const second = await codeFor(user);

      const [older, newer] = await codes(user);
      expect(older.revokedAt).toEqual(clock.now());
      expect(newer.revokedAt).toBeNull();
      // Só o último código é olhado: o antigo conta como errado.
      if (first !== second) {
        const res = await confirm(user, first).expect(400);
        expect(res.body).toMatchObject(INVALID);
      }
      await confirm(user, second).expect(200);
    });

    it('um pedido novo não marca como revogado o código já usado', async () => {
      await confirmed(user);

      await ask(user, OTHER_PHONE).expect(204);

      const [used] = await codes(user);
      expect(used.usedAt).not.toBeNull();
      expect(used.revokedAt).toBeNull();
    });

    describe('intervalo de 1 minuto', () => {
      it('1 ms antes dá 429, sem SMS e sem revogar o código', async () => {
        await ask(user).expect(204);
        clock.advanceMs(MINUTE - 1);

        const res = await ask(user, OTHER_PHONE).expect(429);

        expect(res.body).toMatchObject(TOO_SOON);
        expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
        expect(sms.sent).toHaveLength(1);
        expect((await codes(user)).map((row) => row.revokedAt)).toEqual([null]);
      });

      it('no instante exato passa', async () => {
        await ask(user).expect(204);
        clock.advanceMs(MINUTE);

        await ask(user).expect(204);
      });
    });

    describe('5 códigos por conta em 24 horas', () => {
      beforeEach(async () => {
        for (let n = 1; n <= 5; n++) {
          await ask(user, `1599999000${n}`).expect(204);
          clock.advanceMs(MINUTE);
        }
        sms.reset();
      });

      it('o 6º dá 429, sem SMS nem linha', async () => {
        const res = await ask(user, OTHER_PHONE).expect(429);

        expect(res.body).toMatchObject(DAILY_LIMIT);
        expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
        expect(sms.sent).toEqual([]);
        expect(await codes(user)).toHaveLength(5);
      });

      it('1 ms antes de o primeiro completar 24 horas ainda dá 429', async () => {
        clock.set(new Date(Date.parse(START) + DAY - 1));

        const res = await ask(user).expect(429);

        expect(res.body).toMatchObject(DAILY_LIMIT);
      });

      it('quando o primeiro completa 24 horas, passa', async () => {
        clock.set(new Date(Date.parse(START) + DAY));

        await ask(user).expect(204);
      });
    });

    describe('5 códigos para o mesmo celular, somando as contas', () => {
      let sixth: TestUser;

      beforeEach(async () => {
        for (let n = 1; n <= 5; n++) {
          await ask(await account(n)).expect(204);
          clock.advanceMs(MINUTE);
        }
        sixth = await account(6);
        sms.reset();
      });

      it('a 6ª conta recebe 429, com a mesma mensagem, sem SMS', async () => {
        const res = await ask(sixth).expect(429);

        expect(res.body).toMatchObject(DAILY_LIMIT);
        expectNoSecrets(res.text);
        expect(sms.sent).toEqual([]);
        expect(await codes(sixth)).toHaveLength(0);
      });

      it('a mesma conta ainda pede para outro celular', async () => {
        await ask(sixth, OTHER_PHONE).expect(204);
      });

      it('1 ms antes de o primeiro completar 24 horas ainda dá 429', async () => {
        clock.set(new Date(Date.parse(START) + DAY - 1));

        const res = await ask(sixth).expect(429);

        expect(res.body).toMatchObject(DAILY_LIMIT);
      });

      it('quando o primeiro completa 24 horas, passa', async () => {
        clock.set(new Date(Date.parse(START) + DAY));

        await ask(sixth).expect(204);
      });
    });
  });

  describe('falha no envio', () => {
    let code: string;

    beforeEach(() => {
      sms.onSend = (message: OutgoingSms) => {
        code = /\d{6}/.exec(message.text)?.[0] ?? '';
        return Promise.reject(
          new Error(`recusado: ${message.to}@sms.invalid ${message.text}`),
        );
      };
    });

    afterEach(() => vi.restoreAllMocks());

    it('responde 503 e revoga o código', async () => {
      const res = await ask(user).expect(503);

      expect(res.body).toMatchObject(SEND_FAILED);
      expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
      expectNoSecrets(res.text, code);
      expect((await latest(user))?.revokedAt).toEqual(clock.now());
      const after = await confirm(user, code).expect(400);
      expect(after.body).toMatchObject(EXPIRED);
    });

    it('o pedido que falhou conta no intervalo de 1 minuto', async () => {
      await ask(user).expect(503);

      const res = await ask(user).expect(429);

      expect(res.body).toMatchObject(TOO_SOON);
    });

    it('o log avisa da falha sem o celular nem o código', async () => {
      // O logger do app de teste não imprime avisos: a captura é no Logger.
      const logged: unknown[] = [];
      for (const level of ['log', 'warn', 'error', 'debug'] as const) {
        vi.spyOn(Logger.prototype, level).mockImplementation(
          (...args: unknown[]) => {
            logged.push(...args);
          },
        );
      }

      await ask(user);
      vi.restoreAllMocks();

      const log = logged.map(String).join('\n');
      expect(log).toContain('Falha ao enviar o SMS');
      expectNoSecrets(log, code);
    });
  });

  describe('confirmar', () => {
    it('com o código certo responde 200 com o celular mascarado, sem cache', async () => {
      const code = await codeFor(user);

      const res = await confirm(user, ` ${code} `).expect(200);

      expect(res.body).toEqual({ phoneMasked: MASKED });
      expect(res.headers['cache-control']).toBe('no-store');
      expect((await latest(user))?.usedAt).toEqual(clock.now());
      const saved = await prisma.accountPhone.findUniqueOrThrow({
        where: { userId: user.id },
      });
      expect(saved.confirmedAt).toEqual(clock.now());
    });

    it('o GET devolve o celular mascarado, sem cache', async () => {
      await confirmed(user);

      const res = await read(user).expect(200);

      expect(res.body).toEqual({ phoneMasked: MASKED });
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('o GET de outra conta não vê o celular', async () => {
      await confirmed(user);

      const res = await read(await account(1)).expect(200);

      expect(res.body).toEqual({ phoneMasked: null });
    });

    it('aceita o código que começa por zero', async () => {
      await ask(user).expect(204);
      const row = await latest(user);
      const id = row?.id ?? '';
      await prisma.phoneCode.update({
        where: { id },
        data: {
          codeHash: app.get(PersonalDataCrypto).hashPhoneCode(id, '000042'),
        },
      });

      await confirm(user, '000042').expect(200);
    });

    it.each([
      ['5 dígitos', '12345'],
      ['um número em vez de texto', 123456],
    ])('com %s responde 400 "Código inválido"', async (_case, code) => {
      await ask(user).expect(204);

      const res = await confirm(user, code).expect(400);

      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.errors).toEqual(['Código inválido']);
      expect((await latest(user))?.attempts).toBe(0);
    });

    it('o código errado dá 400 e soma uma tentativa', async () => {
      const code = await codeFor(user);

      const res = await confirm(user, wrong(code)).expect(400);

      expect(res.body).toMatchObject(INVALID);
      expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
      expectNoSecrets(res.text, wrong(code));
      expect(await latest(user)).toMatchObject({
        attempts: 1,
        revokedAt: null,
      });
    });

    it('do 1º ao 4º erro responde INVALID e o 5º já responde EXPIRED', async () => {
      const code = await codeFor(user);
      const seen: [string, number][] = [];

      for (let n = 1; n <= 5; n++) {
        const res = await confirm(user, wrong(code)).expect(400);
        seen.push([
          res.body.code as string,
          (await latest(user))?.attempts ?? -1,
        ]);
      }

      expect(seen).toEqual([
        ['PHONE_CODE_INVALID', 1],
        ['PHONE_CODE_INVALID', 2],
        ['PHONE_CODE_INVALID', 3],
        ['PHONE_CODE_INVALID', 4],
        ['PHONE_CODE_EXPIRED', 5],
      ]);
      expect((await latest(user))?.revokedAt).toEqual(clock.now());
    });

    it('depois do 5º erro, o código certo não vale mais', async () => {
      const code = await codeFor(user);
      for (let n = 1; n <= 5; n++) await confirm(user, wrong(code));

      const res = await confirm(user, code).expect(400);

      expect(res.body).toMatchObject(EXPIRED);
      expect(await prisma.accountPhone.count()).toBe(0);
    });

    it('com as tentativas esgotadas, mesmo sem revogação, não vale', async () => {
      const code = await codeFor(user);
      await prisma.phoneCode.updateMany({ data: { attempts: 5 } });

      const res = await confirm(user, code).expect(400);

      expect(res.body).toMatchObject(EXPIRED);
      expect((await latest(user))?.attempts).toBe(5);
    });

    it('1 ms antes de vencer ainda vale', async () => {
      const code = await codeFor(user);
      clock.advanceMs(10 * MINUTE - 1);

      await confirm(user, code).expect(200);
    });

    it('no instante em que vence já não vale', async () => {
      const code = await codeFor(user);
      clock.advanceMs(10 * MINUTE);

      const res = await confirm(user, code).expect(400);

      expect(res.body).toMatchObject(EXPIRED);
      expectNoSecrets(res.text, code);
      expect(await prisma.accountPhone.count()).toBe(0);
    });

    it('o código usado não vale de novo', async () => {
      const code = await codeFor(user);
      await confirm(user, code).expect(200);

      const res = await confirm(user, code).expect(400);

      expect(res.body).toMatchObject(EXPIRED);
    });

    it('sem pedido nenhum responde EXPIRED', async () => {
      const res = await confirm(user, '123456').expect(400);

      expect(res.body).toMatchObject(EXPIRED);
    });

    it('o código de uma conta não serve para outra', async () => {
      const code = await codeFor(user);
      const other = await account(1);

      const res = await confirm(other, code).expect(400);

      expect(res.body).toMatchObject(EXPIRED);
      expect(await prisma.accountPhone.count()).toBe(0);
    });

    it('o celular novo substitui o antigo, que fica livre para outra conta', async () => {
      await confirmed(user);
      await confirmed(user, OTHER_PHONE);

      expect((await read(user)).body).toEqual({ phoneMasked: OTHER_MASKED });
      expect(await prisma.accountPhone.count()).toBe(1);
      const other = await account(1);
      await confirmed(other);
      expect((await read(other)).body).toEqual({ phoneMasked: MASKED });
    });

    it('o celular de outra conta dá 409 e a conta mantém o antigo', async () => {
      await confirmed(user);
      const other = await account(1);
      await confirmed(other, OTHER_PHONE);
      const code = await codeFor(other);

      const res = await confirm(other, code).expect(409);

      expect(res.body).toMatchObject(REGISTERED);
      expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
      expectNoSecrets(res.text, code);
      expect((await read(other)).body).toEqual({ phoneMasked: OTHER_MASKED });
      expect((await read(user)).body).toEqual({ phoneMasked: MASKED });
    });

    it('o GET /auth/me e o GET /auth/personal-data não trazem o celular', async () => {
      await confirmed(user);

      const me = await server().get('/auth/me').set(auth(user)).expect(200);
      const personal = await server()
        .get('/auth/personal-data')
        .set(auth(user))
        .expect(200);

      expect(Object.keys(me.body).sort()).toEqual([
        'accountComplete',
        'createdAt',
        'email',
        'emailVerified',
        'id',
        'name',
        'roles',
      ]);
      expect(Object.keys(personal.body).sort()).toEqual([
        'birthDate',
        'cpfMasked',
      ]);
    });
  });

  describe('no banco', () => {
    it('nem o celular nem o código aparecem em nenhuma coluna', async () => {
      const code = await codeFor(user);
      await confirm(user, code).expect(200);

      const rows = await prisma.$queryRaw<{ row: string }[]>`
        SELECT row_to_json(a)::text AS "row" FROM "AccountPhone" a
        UNION ALL
        SELECT row_to_json(c)::text AS "row" FROM "PhoneCode" c`;

      expect(rows).toHaveLength(2);
      for (const { row } of rows) expectNoSecrets(row, code);
    });

    const HASH = 'a'.repeat(64);
    const CIPHER = 'v1.a.b.c';

    it.each([
      ['o celular no phoneHash', CIPHER, STORED, 'AccountPhone_phoneHash_chk'],
      [
        'o celular em texto puro',
        STORED,
        HASH,
        'AccountPhone_phoneEncrypted_chk',
      ],
    ])('o CHECK do AccountPhone recusa %s', async (_case, enc, hash, name) => {
      await expect(
        prisma.$executeRaw`
          INSERT INTO "AccountPhone" ("userId", "phoneEncrypted", "phoneHash", "confirmedAt")
          VALUES (${user.id}, ${enc}, ${hash}, now())`,
      ).rejects.toThrow(name);
    });

    it.each([
      [
        'o celular no phoneHash',
        CIPHER,
        STORED,
        HASH,
        'PhoneCode_phoneHash_chk',
      ],
      [
        'o código no codeHash',
        CIPHER,
        HASH,
        '123456',
        'PhoneCode_codeHash_chk',
      ],
      [
        'o celular em texto puro',
        STORED,
        HASH,
        HASH,
        'PhoneCode_phoneEncrypted_chk',
      ],
    ])(
      'o CHECK do PhoneCode recusa %s',
      async (_case, enc, phoneHash, codeHash, name) => {
        await expect(
          prisma.$executeRaw`
            INSERT INTO "PhoneCode" ("id", "userId", "phoneEncrypted", "phoneHash", "codeHash", "createdAt", "expiresAt")
            VALUES ('1', ${user.id}, ${enc}, ${phoneHash}, ${codeHash}, now(), now())`,
        ).rejects.toThrow(name);
      },
    );
  });

  describe('corridas', () => {
    /**
     * Segura a trava até as duas chamadas estarem esperando: as duas chegam ao
     * ponto disputado antes de qualquer uma gravar.
     */
    async function together(
      lock: 'user' | 'phones',
      send: () => Promise<request.Response>[],
    ): Promise<request.Response[]> {
      let results: Promise<request.Response[]> | undefined;
      await prisma.$transaction(async (tx) => {
        if (lock === 'user') {
          await tx.$executeRaw`SELECT 1 FROM "User" WHERE "id" = ${user.id} FOR NO KEY UPDATE`;
        } else {
          await tx.$executeRaw`LOCK TABLE "AccountPhone" IN SHARE MODE`;
        }
        results = Promise.all(send());
        await vi.waitFor(
          async () => {
            // Fora da transação: dentro dela o pg_stat_activity é um retrato fixo.
            const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
              SELECT count(*)::int AS "waiting" FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'`;
            expect(waiting).toBe(2);
          },
          { timeout: 3000 },
        );
      });
      return (await results) ?? [];
    }

    const statuses = (responses: request.Response[]) =>
      responses.map((res) => res.status).sort((a, b) => a - b);

    it('dois pedidos simultâneos da mesma conta dão um 204 e um PHONE_CODE_TOO_SOON, com um SMS só', async () => {
      const responses = await together('user', () => [
        ask(user).then((res) => res),
        ask(user).then((res) => res),
      ]);

      expect(statuses(responses)).toEqual([204, 429]);
      expect(responses.find((res) => res.status === 429)?.body).toMatchObject(
        TOO_SOON,
      );
      expect(sms.sent).toHaveLength(1);
      expect(await codes(user)).toHaveLength(1);
    });

    it('dois envios simultâneos do código errado somam duas tentativas', async () => {
      const code = await codeFor(user);

      const responses = await together('user', () => [
        confirm(user, wrong(code)).then((res) => res),
        confirm(user, wrong(code)).then((res) => res),
      ]);

      expect(statuses(responses)).toEqual([400, 400]);
      expect((await latest(user))?.attempts).toBe(2);
    });

    it('duas contas com o mesmo celular dão um 200 e um PHONE_ALREADY_REGISTERED', async () => {
      const other = await account(1);
      const mine = await codeFor(user);
      const theirs = await codeFor(other);

      const responses = await together('phones', () => [
        confirm(user, mine).then((res) => res),
        confirm(other, theirs).then((res) => res),
      ]);

      expect(statuses(responses)).toEqual([200, 409]);
      expect(responses.find((res) => res.status === 409)?.body).toMatchObject(
        REGISTERED,
      );
      expect(await prisma.accountPhone.count()).toBe(1);
    });
  });

  describe('falha ao gravar', () => {
    afterEach(async () => {
      vi.restoreAllMocks();
      await prisma.$executeRaw`ALTER TABLE "PhoneCode" DROP CONSTRAINT IF EXISTS "test_force_500"`;
      await prisma.$executeRaw`ALTER TABLE "AccountPhone" DROP CONSTRAINT IF EXISTS "test_force_500"`;
    });

    it('o 500 do pedido não leva o celular na resposta nem no log', async () => {
      // NOT VALID: não confere as linhas que já existem, só recusa as novas.
      await prisma.$executeRaw`ALTER TABLE "PhoneCode" ADD CONSTRAINT "test_force_500" CHECK (false) NOT VALID`;
      const written = captureOutput();

      const res = await ask(user, '(15) 99999-1234');
      vi.restoreAllMocks();

      expect(res.status).toBe(500);
      expect(res.body.code).toBe('INTERNAL_ERROR');
      expectNoSecrets(res.text);
      const log = written.join('');
      expect(log).toContain('Erro não tratado em POST /auth/phone/request');
      expectNoSecrets(log);
      expect(sms.sent).toEqual([]);
    });

    it('o 500 da confirmação não leva o celular nem o código', async () => {
      const code = await codeFor(user);
      await prisma.$executeRaw`ALTER TABLE "AccountPhone" ADD CONSTRAINT "test_force_500" CHECK (false) NOT VALID`;
      const written = captureOutput();

      const res = await confirm(user, code);
      vi.restoreAllMocks();

      expect(res.status).toBe(500);
      expectNoSecrets(res.text, code);
      const log = written.join('');
      expect(log).toContain('Erro não tratado em POST /auth/phone/confirm');
      expectNoSecrets(log, code);
    });
  });
});

describe('Celular sem provedor de SMS (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(app);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  it('o pedido responde 503, sem gravar nada', async () => {
    const user = await registerAndLogin(app, 'maria@x.com', 'Maria');

    const res = await request(app.getHttpServer())
      .post(REQUEST)
      .set('Authorization', `Bearer ${user.token}`)
      .send({ phone: PHONE })
      .expect(503);

    expect(res.body).toMatchObject(SEND_FAILED);
    expect(await app.get(PrismaService).phoneCode.count()).toBe(0);
  });
});

describe('Rate limit real das rotas do celular (e2e)', () => {
  let seedApp: INestApplication<App>;
  let app: INestApplication<App>;

  beforeAll(async () => {
    seedApp = await createTestApp();
    app = await createTestApp({ realThrottler: true });
  });

  beforeEach(async () => {
    await resetDatabase(seedApp);
  });

  afterAll(async () => {
    await closeTestApp(app);
    await closeTestApp(seedApp);
  });

  it.each([
    [REQUEST, { phone: PHONE }, 503],
    [CONFIRM, { code: '123456' }, 400],
  ])(
    'POST %s responde 429 na 6ª requisição do mesmo IP no minuto',
    async (path, body, status) => {
      const user = await registerAndLogin(seedApp, 'maria@x.com', 'Maria');
      const send = () =>
        request(app.getHttpServer())
          .post(path)
          .set('Authorization', `Bearer ${user.token}`)
          .send(body);
      const firstFive: number[] = [];
      for (let n = 0; n < 5; n++) firstFive.push((await send()).status);

      const res = await send();

      expect(firstFive).toEqual(Array(5).fill(status));
      expect(res.status).toBe(429);
      expect(res.body.code).toBe('TOO_MANY_REQUESTS');
      expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
    },
  );
});

describe('SMS_PROVIDER na subida (e2e)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /** O ConfigModule lê o ambiente quando o AppModule é importado. */
  function stub(values: Record<string, string>): void {
    for (const [name, value] of Object.entries(values)) {
      vi.stubEnv(name, value);
    }
    vi.resetModules();
  }

  const EMAIL_ON = {
    EMAIL_ENABLED: 'true',
    SMTP_URL: 'smtp://127.0.0.1:1025',
    EMAIL_FROM: 'nao-responda@carcheck.local',
    WEB_BASE_URL: 'http://localhost:5173',
  };

  it.each([
    ['um valor desconhecido', { SMS_PROVIDER: 'twilio' }, 'SMS_PROVIDER'],
    [
      'simulated com o e-mail desligado',
      { SMS_PROVIDER: 'simulated', COOKIE_SECURE: 'false' },
      'EMAIL_ENABLED=true',
    ],
    [
      'simulated com o cookie Secure',
      { ...EMAIL_ON, SMS_PROVIDER: 'simulated', COOKIE_SECURE: 'true' },
      'COOKIE_SECURE=false',
    ],
  ])('a API não sobe com %s', async (_case, values, message) => {
    stub(values);
    const testApp = await import('./support/test-app.js');

    const boot = testApp.createTestApp().then(async (app) => {
      await testApp.closeTestApp(app);
    });

    await expect(boot).rejects.toThrow(message);
  });

  it('com simulated, o SMS sai pelo envio de e-mails', async () => {
    stub({ ...EMAIL_ON, SMS_PROVIDER: 'simulated', COOKIE_SECURE: 'false' });
    const testApp = await import('./support/test-app.js');
    const fixtures = await import('./support/fixtures.js');
    const { EMAIL_SENDER } = await import('../src/email/email-sender.js');
    const { FakeEmailSender } = await import('./support/fake-email-sender.js');
    const email = new FakeEmailSender();
    const app = await testApp.createTestApp({
      configure: (builder) =>
        builder.overrideProvider(EMAIL_SENDER).useValue(email),
    });

    try {
      await testApp.resetDatabase(app);
      const user = await fixtures.registerAndLogin(app, 'maria@x.com');
      await request(app.getHttpServer())
        .post(REQUEST)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ phone: PHONE })
        .expect(204);

      expect(email.sent).toMatchObject([
        { to: `${STORED}@sms.invalid`, subject: 'SMS simulado' },
      ]);
    } finally {
      await testApp.closeTestApp(app);
    }
  });
});
