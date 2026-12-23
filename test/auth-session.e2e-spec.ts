import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { jpeg } from './support/images.js';
import { sessionTokenFrom } from './support/session-token.js';

/**
 * Sessão por cookie httpOnly, logout e trava contra requisições de outros
 * sites. O ConfigModule lê o ambiente quando o AppModule é importado, então
 * cada modo recarrega os módulos (vi.resetModules) e importa a app de novo.
 */
type TestAppModule = typeof import('./support/test-app.js');
type Fixtures = typeof import('./support/fixtures.js');

interface Context {
  app: INestApplication<App>;
  prisma: PrismaService;
  testApp: TestAppModule;
  fixtures: Fixtures;
}

async function boot(secure: string, expiresIn: string): Promise<Context> {
  vi.stubEnv('COOKIE_SECURE', secure);
  vi.stubEnv('JWT_EXPIRES_IN_SECONDS', expiresIn);
  vi.resetModules();
  const testApp = await import('./support/test-app.js');
  const fixtures = await import('./support/fixtures.js');
  const prismaModule = await import('../src/prisma/prisma.service.js');
  const app = await testApp.createTestApp();
  return {
    app,
    prisma: app.get(prismaModule.PrismaService),
    testApp,
    fixtures,
  };
}

async function shutdown(context: Context | undefined): Promise<void> {
  if (context) await context.testApp.closeTestApp(context.app);
  vi.unstubAllEnvs();
}

function setCookies(res: request.Response): string[] {
  return (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
}

/** A linha do Set-Cookie sem o token e sem a data, que mudam a cada login. */
function redacted(line: string, token: string): string {
  return line
    .replace(token, '[token]')
    .replace(/Expires=(?!Thu, 01 Jan 1970)[^;]+/, 'Expires=[data]');
}

async function sessionOf(context: Context, email: string) {
  const user = await context.fixtures.registerAndLogin(context.app, email);
  const name =
    process.env.COOKIE_SECURE === 'false'
      ? 'carcheck_session'
      : '__Host-carcheck_session';
  return { ...user, cookie: `${name}=${user.token}` };
}

/** Troca um caractere do meio da assinatura. */
function tamper(token: string): string {
  const i = token.lastIndexOf('.') + 5;
  return (
    token.slice(0, i) + (token[i] === 'a' ? 'b' : 'a') + token.slice(i + 1)
  );
}

async function expiredToken(context: Context, sub: string): Promise<string> {
  return context.app
    .get(JwtService, { strict: false })
    .signAsync({ sub, email: 'x@x.com' }, { expiresIn: -60 });
}

describe.each([
  {
    secure: 'true',
    expiresIn: '900',
    name: '__Host-carcheck_session',
    otherName: 'carcheck_session',
    loginLine:
      '__Host-carcheck_session=[token]; Max-Age=900; Path=/; Expires=[data]; HttpOnly; Secure; SameSite=Strict',
    logoutLine:
      '__Host-carcheck_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Strict',
  },
  {
    secure: 'false',
    expiresIn: '1800',
    name: 'carcheck_session',
    otherName: '__Host-carcheck_session',
    loginLine:
      'carcheck_session=[token]; Max-Age=1800; Path=/; Expires=[data]; HttpOnly; SameSite=Strict',
    logoutLine:
      'carcheck_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Strict',
  },
])('Cookie de sessão com COOKIE_SECURE=$secure (e2e)', (mode) => {
  let context: Context;
  const server = () => context.app.getHttpServer();

  beforeAll(async () => {
    context = await boot(mode.secure, mode.expiresIn);
  });

  beforeEach(async () => {
    await context.testApp.resetDatabase(context.app);
  });

  afterAll(async () => {
    await shutdown(context);
  });

  async function login() {
    await context.fixtures.registerAndLogin(context.app, 'maria@x.com');
    return request(server())
      .post('/auth/login')
      .send({
        email: 'maria@x.com',
        password: context.fixtures.DEFAULT_PASSWORD,
      })
      .expect(200);
  }

  it('o login grava um único cookie, com um JWT válido do usuário que entrou e os atributos exatos', async () => {
    const res = await login();
    const token = sessionTokenFrom(res);
    const claims = await context.app
      .get(JwtService, { strict: false })
      .verifyAsync<{ sub: string; email: string }>(token);
    const user = await context.prisma.user.findUniqueOrThrow({
      where: { email: 'maria@x.com' },
    });

    expect(setCookies(res).map((line) => redacted(line, token))).toEqual([
      mode.loginLine,
    ]);
    expect(claims).toMatchObject({ sub: user.id, email: user.email });
  });

  it('o Max-Age do cookie é a duração do token', async () => {
    const res = await login();
    const token = sessionTokenFrom(res);
    const claims = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString(),
    ) as { iat: number; exp: number };

    expect(claims.exp - claims.iat).toBe(Number(mode.expiresIn));
    expect(setCookies(res)[0]).toContain(`; Max-Age=${mode.expiresIn};`);
  });

  it('o login responde com Cache-Control: no-store e só o user no corpo', async () => {
    const res = await login();

    expect(res.headers['cache-control']).toBe('no-store');
    expect(Object.keys(res.body).sort()).toEqual(['user']);
  });

  it('o texto da resposta do login não contém o token do cookie', async () => {
    const res = await login();
    const token = sessionTokenFrom(res);

    // Booleano de propósito: a falha não imprime o token nem o corpo.
    expect(res.text.includes(token)).toBe(false);
  });

  it.each([
    ['401, senha errada', { email: 'maria@x.com', password: 'errada123' }, 401],
    ['401, e-mail sem conta', { email: 'z@x.com', password: 'errada123' }, 401],
    ['400, corpo inválido', { email: 'maria' }, 400],
  ])('não manda Set-Cookie no %s', async (_caso, body, status) => {
    await context.fixtures.registerAndLogin(context.app, 'maria@x.com');

    const res = await request(server())
      .post('/auth/login')
      .send(body)
      .expect(status);

    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('só com o cookie, o GET /auth/me responde 200', async () => {
    const user = await sessionOf(context, 'maria@x.com');

    const res = await request(server())
      .get('/auth/me')
      .set('Cookie', user.cookie)
      .expect(200);

    expect(res.body.id).toBe(user.id);
  });

  it('o cookie com o nome do outro modo não vale', async () => {
    const user = await sessionOf(context, 'maria@x.com');

    const res = await request(server())
      .get('/auth/me')
      .set('Cookie', `${mode.otherName}=${user.token}`)
      .expect(401);

    expect(res.body.message).toBe('Token não informado');
  });

  it.each([
    ['com o cookie da sessão', 'valido'],
    ['sem cookie', 'nenhum'],
    ['com um cookie inválido', 'invalido'],
    ['com um cookie vencido', 'vencido'],
  ])('o logout responde 204 %s e apaga o cookie', async (_caso, kind) => {
    const user = await sessionOf(context, 'maria@x.com');
    const cookies: Record<string, string | undefined> = {
      valido: user.cookie,
      nenhum: undefined,
      invalido: `${mode.name}=lixo`,
      vencido: `${mode.name}=${await expiredToken(context, user.id)}`,
    };
    const req = request(server()).post('/auth/logout');
    const cookie = cookies[kind];
    if (cookie) void req.set('Cookie', cookie);

    const res = await req.expect(204);

    expect(res.text).toBe('');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(setCookies(res)).toEqual([mode.logoutLine]);
  });
});

describe('Sessão por cookie e trava contra outros sites (e2e)', () => {
  let context: Context;
  const server = () => context.app.getHttpServer();

  beforeAll(async () => {
    context = await boot('true', '3600');
  });

  beforeEach(async () => {
    await context.testApp.resetDatabase(context.app);
  });

  afterAll(async () => {
    await shutdown(context);
  });

  describe('autenticação', () => {
    it.each([
      ['adulterado', (token: string) => tamper(token)],
      ['que não é um JWT', () => 'lixo'],
    ])('cookie %s responde 401', async (_caso, change) => {
      const user = await sessionOf(context, 'maria@x.com');

      const res = await request(server())
        .get('/auth/me')
        .set('Cookie', `__Host-carcheck_session=${change(user.token)}`)
        .expect(401);

      expect(res.body.message).toBe('Token inválido ou expirado');
    });

    it('cookie vencido responde 401', async () => {
      const user = await sessionOf(context, 'maria@x.com');

      const res = await request(server())
        .get('/auth/me')
        .set(
          'Cookie',
          `__Host-carcheck_session=${await expiredToken(context, user.id)}`,
        )
        .expect(401);

      expect(res.body.message).toBe('Token inválido ou expirado');
    });

    it.each([
      ['Bearer lixo', 'Token inválido ou expirado'],
      ['Basic x', 'Token não informado'],
    ])(
      'Authorization "%s" com o cookie válido responde 401: não cai para o cookie',
      async (authorization, message) => {
        const user = await sessionOf(context, 'maria@x.com');

        const res = await request(server())
          .get('/auth/me')
          .set('Cookie', user.cookie)
          .set('Authorization', authorization)
          .expect(401);

        expect(res.body.message).toBe(message);
      },
    );

    it('o Bearer sozinho continua funcionando', async () => {
      const user = await sessionOf(context, 'maria@x.com');

      await request(server())
        .get('/auth/me')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);
    });

    it('só com o cookie, cria um anúncio (rota de escrita)', async () => {
      const user = await sessionOf(context, 'maria@x.com');

      await request(server())
        .post('/listings')
        .set('Cookie', user.cookie)
        .send(context.fixtures.listingPayload())
        .expect(201);

      expect(await context.prisma.listing.count()).toBe(1);
    });

    it('só com o cookie, usa uma rota com RolesGuard', async () => {
      const user = await sessionOf(context, 'joao@x.com');
      await request(server())
        .post('/inspectors/me')
        .set('Cookie', user.cookie)
        .send(context.fixtures.inspectorProfilePayload)
        .expect(201);

      const res = await request(server())
        .patch('/inspectors/me')
        .set('Cookie', user.cookie)
        .send({ bio: 'Nova descrição do avaliador, com mais detalhes.' })
        .expect(200);

      expect(res.body.bio).toBe(
        'Nova descrição do avaliador, com mais detalhes.',
      );
    });
  });

  describe('trava contra outros sites', () => {
    const CROSS = ['cross-site', 'same-site', 'desconhecido'];
    const MESSAGE = 'Requisição de outro site não permitida';

    it.each(CROSS)(
      'login com Sec-Fetch-Site %s: 403 sem Set-Cookie',
      async (site) => {
        await sessionOf(context, 'maria@x.com');

        const res = await request(server())
          .post('/auth/login')
          .set('Sec-Fetch-Site', site)
          .type('form')
          .send({
            email: 'maria@x.com',
            password: context.fixtures.DEFAULT_PASSWORD,
          })
          .expect(403);

        expect(res.body.message).toBe(MESSAGE);
        expect(res.headers['set-cookie']).toBeUndefined();
      },
    );

    it('cadastro cross-site: 403 e nenhum usuário criado', async () => {
      const res = await request(server())
        .post('/auth/register')
        .set('Sec-Fetch-Site', 'cross-site')
        .send({
          name: 'Maria',
          email: 'maria@x.com',
          password: context.fixtures.DEFAULT_PASSWORD,
        })
        .expect(403);

      expect(res.body.message).toBe(MESSAGE);
      expect(await context.prisma.user.count()).toBe(0);
    });

    it.each(CROSS)(
      'logout com Sec-Fetch-Site %s: 403 sem Set-Cookie',
      async (site) => {
        const user = await sessionOf(context, 'maria@x.com');

        const res = await request(server())
          .post('/auth/logout')
          .set('Cookie', user.cookie)
          .set('Sec-Fetch-Site', site)
          .expect(403);

        expect(res.headers['set-cookie']).toBeUndefined();
      },
    );

    it.each(CROSS)(
      'rota autenticada com Sec-Fetch-Site %s: 403 e nada no banco, com cookie ou Bearer',
      async (site) => {
        const user = await sessionOf(context, 'maria@x.com');

        const byCookie = await request(server())
          .post('/listings')
          .set('Cookie', user.cookie)
          .set('Sec-Fetch-Site', site)
          .send(context.fixtures.listingPayload())
          .expect(403);
        const byBearer = await request(server())
          .post('/listings')
          .set('Authorization', `Bearer ${user.token}`)
          .set('Sec-Fetch-Site', site)
          .send(context.fixtures.listingPayload())
          .expect(403);

        expect(byCookie.body.message).toBe(MESSAGE);
        expect(byBearer.body.message).toBe(MESSAGE);
        expect(await context.prisma.listing.count()).toBe(0);
      },
    );

    it.each(CROSS)(
      'envio de foto em multipart com Sec-Fetch-Site %s: 403 e nenhuma foto',
      async (site) => {
        const user = await sessionOf(context, 'maria@x.com');
        const listing = await request(server())
          .post('/listings')
          .set('Cookie', user.cookie)
          .send(context.fixtures.listingPayload())
          .expect(201);

        const res = await request(server())
          .post(`/listings/${(listing.body as { id: string }).id}/photos`)
          .set('Cookie', user.cookie)
          .set('Sec-Fetch-Site', site)
          .attach('file', await jpeg(100, 100), 'foto.jpg')
          .expect(403);

        expect(res.body.message).toBe(MESSAGE);
        expect(await context.prisma.listingPhoto.count()).toBe(0);
      },
    );

    it.each([['same-origin'], ['none'], [undefined]])(
      'Sec-Fetch-Site %s passa',
      async (site) => {
        const user = await sessionOf(context, 'maria@x.com');
        const req = request(server())
          .post('/listings')
          .set('Cookie', user.cookie);
        if (site) void req.set('Sec-Fetch-Site', site);

        await req.send(context.fixtures.listingPayload()).expect(201);
      },
    );

    it('GET com cross-site passa', async () => {
      const user = await sessionOf(context, 'maria@x.com');

      await request(server())
        .get('/auth/me')
        .set('Cookie', user.cookie)
        .set('Sec-Fetch-Site', 'cross-site')
        .expect(200);
    });

    it('o 403 sai no formato global, com no-store e os cabeçalhos do helmet', async () => {
      const res = await request(server())
        .post('/auth/logout')
        .set('Sec-Fetch-Site', 'cross-site')
        .expect(403);

      expect(Object.keys(res.body).sort()).toEqual(context.fixtures.ERROR_KEYS);
      expect(res.body).toMatchObject({
        statusCode: 403,
        code: 'FORBIDDEN',
        error: 'Forbidden',
        message: MESSAGE,
        path: '/auth/logout',
      });
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['content-security-policy']).toContain(
        "default-src 'self'",
      );
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(res.headers['strict-transport-security']).toContain('max-age=');
    });

    it('vem antes do 415: corpo text/plain cross-site responde 403', async () => {
      const res = await request(server())
        .post('/auth/login')
        .set('Sec-Fetch-Site', 'cross-site')
        .set('Content-Type', 'text/plain')
        .send('x')
        .expect(403);

      expect(res.body.message).toBe(MESSAGE);
    });
  });
});
