import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { CLOCK } from '../src/common/clock/clock.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { FakeClock } from './support/fake-clock.js';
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

const PATH = '/auth/personal-data';
const START = '2030-01-01T12:00:00.000Z';
/** CPFs fictícios, só com os dígitos verificadores certos. */
const CPF = '52998224725';
const OTHER_CPF = '12345678909';
const BODY = { cpf: CPF, birthDate: '1990-05-20' };
const SAVED = { cpfMasked: '***.***.***-25', birthDate: '1990-05-20' };
const EMPTY = { cpfMasked: null, birthDate: null };

const ALREADY_SAVED = {
  statusCode: 409,
  code: 'PERSONAL_DATA_ALREADY_SAVED',
  message: 'O CPF e a data de nascimento já foram salvos.',
};
const CPF_TAKEN = {
  statusCode: 409,
  code: 'CPF_ALREADY_REGISTERED',
  message: 'Este CPF já está em uso em outra conta.',
};
const UNDERAGE = {
  statusCode: 400,
  code: 'UNDERAGE',
  message: 'É preciso ter 18 anos ou mais.',
};

/** Nenhuma forma do CPF pode estar no texto. */
function expectNoCpf(text: string, cpf = CPF): void {
  expect(text).not.toContain(cpf);
  expect(text).not.toContain(cpf.slice(0, 9));
  expect(text).not.toContain(
    `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}`,
  );
}

describe('Dados pessoais (e2e)', () => {
  const clock = new FakeClock();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let user: TestUser;

  beforeAll(async () => {
    app = await createTestApp({
      configure: (builder) => builder.overrideProvider(CLOCK).useValue(clock),
    });
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    clock.set(START);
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
  const save = (who: TestUser, body: object = BODY) =>
    server().post(PATH).set(auth(who)).send(body);
  const read = (who: TestUser) => server().get(PATH).set(auth(who));
  const rows = () => prisma.personalData.count();
  const other = () =>
    registerAndLogin(app, 'joao@x.com', 'João', { accountComplete: false });

  describe('acesso', () => {
    it.each(['post', 'get'] as const)(
      '%s sem login responde 401',
      async (method) => {
        const res = await server()[method](PATH).expect(401);

        expect(res.body.code).toBe('UNAUTHENTICATED');
      },
    );

    it.each([
      ['válido', BODY],
      ['inválido', { extra: 1 }],
    ])(
      'sem o e-mail confirmado, o POST com corpo %s dá 403 e não grava nada',
      async (_case, body) => {
        const unconfirmed = await registerAndLogin(app, 'nova@x.com', 'Nina', {
          emailVerified: false,
        });

        const res = await save(unconfirmed, body).expect(403);

        expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
        expect(await rows()).toBe(0);
      },
    );

    it('sem o e-mail confirmado, o GET responde os dois campos null', async () => {
      const unconfirmed = await registerAndLogin(app, 'nova@x.com', 'Nina', {
        emailVerified: false,
      });

      const res = await read(unconfirmed).expect(200);

      expect(res.body).toEqual(EMPTY);
    });
  });

  describe('salvar e ler', () => {
    it('responde 201 com o CPF mascarado e a data, sem cache', async () => {
      const res = await save(user).expect(201);

      expect(res.body).toEqual(SAVED);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(await rows()).toBe(1);
    });

    it('o GET devolve os dados salvos, sem cache', async () => {
      await save(user).expect(201);

      const res = await read(user).expect(200);

      expect(res.body).toEqual(SAVED);
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('sem dados, o GET responde os dois campos null, sem cache', async () => {
      const res = await read(user).expect(200);

      expect(res.body).toEqual(EMPTY);
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('o GET de outra conta não vê os dados', async () => {
      await save(user).expect(201);

      const res = await read(await other()).expect(200);

      expect(res.body).toEqual(EMPTY);
    });

    it('aceita o CPF com pontuação e espaços nas pontas', async () => {
      const res = await save(user, {
        ...BODY,
        cpf: ' 529.982.247-25 ',
      }).expect(201);

      expect(res.body).toEqual(SAVED);
    });

    it('grava a hora do CLOCK', async () => {
      await save(user).expect(201);

      const saved = await prisma.personalData.findUniqueOrThrow({
        where: { userId: user.id },
      });
      expect(saved.createdAt).toEqual(clock.now());
    });

    it('depois de apagar a linha no banco, a pessoa preenche de novo', async () => {
      await save(user).expect(201);
      await prisma.personalData.delete({ where: { userId: user.id } });

      await save(user, { ...BODY, cpf: OTHER_CPF }).expect(201);
    });

    it('o GET /auth/me não traz os dados pessoais', async () => {
      await save(user).expect(201);

      const res = await server().get('/auth/me').set(auth(user)).expect(200);

      expect(Object.keys(res.body).sort()).toEqual([
        'accountComplete',
        'createdAt',
        'email',
        'emailVerified',
        'id',
        'name',
        'roles',
      ]);
    });
  });

  describe('no banco', () => {
    it('o CPF não aparece em nenhuma coluna, nem com pontuação', async () => {
      await save(user, { ...BODY, cpf: '529.982.247-25' }).expect(201);

      const [{ row }] = await prisma.$queryRaw<{ row: string }[]>`
        SELECT row_to_json(p)::text AS "row" FROM "PersonalData" p`;

      expectNoCpf(row);
    });

    const insert = (cpfEncrypted: string, cpfHash: string) =>
      prisma.$executeRaw`
        INSERT INTO "PersonalData" ("userId", "cpfEncrypted", "cpfHash", "birthDate")
        VALUES (${user.id}, ${cpfEncrypted}, ${cpfHash}, DATE '1990-05-20')`;

    it.each([
      ['o CPF em texto puro no cpfHash', 'v1.a.b.c', CPF],
      ['um hash em maiúsculas', 'v1.a.b.c', 'A'.repeat(64)],
    ])('o CHECK do hash recusa %s', async (_case, encrypted, hash) => {
      await expect(insert(encrypted, hash)).rejects.toThrow(
        'PersonalData_cpfHash_chk',
      );
    });

    it('o CHECK do cifrado recusa o CPF em texto puro', async () => {
      await expect(insert(CPF, 'a'.repeat(64))).rejects.toThrow(
        'PersonalData_cpfEncrypted_chk',
      );
    });
  });

  describe('dados já salvos e CPF repetido', () => {
    it.each([
      ['o mesmo corpo', BODY],
      ['outro CPF', { ...BODY, cpf: OTHER_CPF }],
      ['uma data de menor de idade', { ...BODY, birthDate: '2020-01-01' }],
    ])(
      'o segundo envio com %s dá 409 e não muda o que estava salvo',
      async (_case, body) => {
        await save(user).expect(201);

        const res = await save(user, body).expect(409);

        expect(res.body).toMatchObject(ALREADY_SAVED);
        expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
        expectNoCpf(res.text, body.cpf);
        expect((await read(user)).body).toEqual(SAVED);
      },
    );

    it('com dados salvos, o CPF de outra conta ainda dá PERSONAL_DATA_ALREADY_SAVED', async () => {
      await save(user).expect(201);
      const second = await other();
      await save(second, { ...BODY, cpf: OTHER_CPF }).expect(201);

      const res = await save(second).expect(409);

      expect(res.body).toMatchObject(ALREADY_SAVED);
    });

    it('o CPF de outra conta, com pontuação diferente, dá 409', async () => {
      await save(user).expect(201);
      const second = await other();

      const res = await save(second, {
        ...BODY,
        cpf: '529.982.247-25',
      }).expect(409);

      expect(res.body).toMatchObject(CPF_TAKEN);
      expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
      expectNoCpf(res.text);
      expect(await rows()).toBe(1);
    });
  });

  describe('validação e idade', () => {
    it.each([
      ['CPF inválido', { ...BODY, cpf: '52998224724' }],
      ['Data de nascimento inválida', { ...BODY, birthDate: '2000-02-30' }],
      ['Data de nascimento inválida', { ...BODY, birthDate: '2030-01-02' }],
    ])('responde 400 "%s", sem devolver o CPF', async (message, body) => {
      const res = await save(user, body).expect(400);

      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.errors).toEqual([message]);
      expect(Object.keys(res.body).sort()).toEqual(VALIDATION_ERROR_KEYS);
      expectNoCpf(res.text, body.cpf);
      expect(await rows()).toBe(0);
    });

    it('sem corpo, pede os dois campos', async () => {
      const res = await save(user, {}).expect(400);

      expect([...(res.body.errors as string[])].sort()).toEqual([
        'CPF inválido',
        'Data de nascimento inválida',
      ]);
    });

    it.each([
      ['um dia antes de fazer 18', '2012-01-02'],
      ['nascido hoje', '2030-01-01'],
    ])('%s: 400 UNDERAGE, sem gravar nada', async (_case, birthDate) => {
      const res = await save(user, { ...BODY, birthDate }).expect(400);

      expect(res.body).toMatchObject(UNDERAGE);
      expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
      expectNoCpf(res.text);
      expect(await rows()).toBe(0);
    });

    it('quem faz 18 anos hoje passa', async () => {
      await save(user, { ...BODY, birthDate: '2012-01-01' }).expect(201);
    });

    it('quem nasceu em 29/02 não passa em 28/02 de ano comum', async () => {
      clock.set('2030-02-28T12:00:00.000Z');

      const res = await save(user, {
        ...BODY,
        birthDate: '2012-02-29',
      }).expect(400);

      expect(res.body).toMatchObject(UNDERAGE);
    });

    it('quem nasceu em 29/02 passa em 01/03 de ano comum', async () => {
      clock.set('2030-03-01T12:00:00.000Z');

      await save(user, { ...BODY, birthDate: '2012-02-29' }).expect(201);
    });

    describe('quando em UTC já é o dia seguinte ao de Brasília', () => {
      beforeEach(() => clock.set('2030-01-02T02:00:00.000Z'));

      it('a idade é contada pelo dia de Brasília', async () => {
        const res = await save(user, {
          ...BODY,
          birthDate: '2012-01-02',
        }).expect(400);

        expect(res.body).toMatchObject(UNDERAGE);
      });

      it('a data de amanhã em Brasília é futura', async () => {
        const res = await save(user, {
          ...BODY,
          birthDate: '2030-01-02',
        }).expect(400);

        expect(res.body.errors).toEqual(['Data de nascimento inválida']);
      });
    });
  });

  describe('corridas', () => {
    /**
     * Segura as gravações (SHARE deixa ler) até as duas chamadas estarem
     * esperando: as duas passam pela checagem antes de qualquer uma gravar.
     */
    async function together(
      send: () => Promise<request.Response>[],
    ): Promise<request.Response[]> {
      let results: Promise<request.Response[]> | undefined;
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`LOCK TABLE "PersonalData" IN SHARE MODE`;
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
    const loser = (responses: request.Response[]) =>
      responses.find((res) => res.status === 409)?.body as object;

    it.each([
      ['o mesmo CPF', CPF],
      ['CPFs diferentes', OTHER_CPF],
    ])(
      'duas chamadas simultâneas da mesma conta, com %s, dão um 201 e um PERSONAL_DATA_ALREADY_SAVED',
      async (_case, cpf) => {
        const responses = await together(() => [
          save(user).then((res) => res),
          save(user, { ...BODY, cpf }).then((res) => res),
        ]);

        expect(statuses(responses)).toEqual([201, 409]);
        expect(loser(responses)).toMatchObject(ALREADY_SAVED);
        expect(await rows()).toBe(1);
      },
    );

    it('duas contas com o mesmo CPF dão um 201 e um CPF_ALREADY_REGISTERED', async () => {
      const second = await other();

      const responses = await together(() => [
        save(user).then((res) => res),
        save(second).then((res) => res),
      ]);

      expect(statuses(responses)).toEqual([201, 409]);
      expect(loser(responses)).toMatchObject(CPF_TAKEN);
      expect(await rows()).toBe(1);
    });
  });

  describe('falha ao gravar', () => {
    afterEach(async () => {
      vi.restoreAllMocks();
      await prisma.$executeRaw`ALTER TABLE "PersonalData" DROP CONSTRAINT IF EXISTS "test_force_500"`;
    });

    it('o 500 não leva o CPF na resposta nem no log', async () => {
      // NOT VALID: não confere as linhas que já existem, só recusa as novas.
      await prisma.$executeRaw`ALTER TABLE "PersonalData" ADD CONSTRAINT "test_force_500" CHECK (false) NOT VALID`;
      const written: string[] = [];
      const capture = (chunk: unknown) => {
        written.push(String(chunk));
        return true;
      };
      vi.spyOn(process.stdout, 'write').mockImplementation(capture);
      vi.spyOn(process.stderr, 'write').mockImplementation(capture);

      const res = await save(user, { ...BODY, cpf: '529.982.247-25' });
      vi.restoreAllMocks();

      expect(res.status).toBe(500);
      expect(res.body.code).toBe('INTERNAL_ERROR');
      expectNoCpf(res.text);
      const log = written.join('');
      expect(log).toContain('Erro não tratado em POST /auth/personal-data');
      expectNoCpf(log);
    });
  });
});

describe('Rate limit real de POST /auth/personal-data (e2e)', () => {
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

  it('responde 429 na 6ª requisição do mesmo IP no minuto', async () => {
    const user = await registerAndLogin(seedApp, 'maria@x.com', 'Maria', {
      accountComplete: false,
    });
    const send = () =>
      request(app.getHttpServer())
        .post(PATH)
        .set('Authorization', `Bearer ${user.token}`)
        .send(BODY);
    const firstFive: number[] = [];
    for (let n = 0; n < 5; n++) firstFive.push((await send()).status);

    const res = await send();

    expect(firstFive).toEqual([201, 409, 409, 409, 409]);
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('TOO_MANY_REQUESTS');
    expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
  });
});

describe('Sem a PERSONAL_DATA_KEY (e2e)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ['ausente', ''],
    ['inválida', 'curta'],
  ])('a API não sobe com a chave %s', async (_case, value) => {
    // O ConfigModule lê o ambiente quando o AppModule é importado.
    vi.stubEnv('PERSONAL_DATA_KEY', value);
    vi.resetModules();
    const testApp = await import('./support/test-app.js');

    const boot = testApp.createTestApp().then(async (app) => {
      await testApp.closeTestApp(app);
    });

    await expect(boot).rejects.toThrow('PERSONAL_DATA_KEY');
  });
});
