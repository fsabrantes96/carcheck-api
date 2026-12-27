import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { CLOCK } from '../src/common/clock/clock.js';
import { EMAIL_CONFIG } from '../src/config/email-config.js';
import { EmailDispatchService } from '../src/email/email-dispatch.service.js';
import { enqueueEmail } from '../src/email/email-queue.js';
import { EMAIL_SENDER } from '../src/email/email-sender.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { FakeClock } from './support/fake-clock.js';
import { FakeEmailSender } from './support/fake-email-sender.js';
import {
  inspectorProfilePayload,
  registerAndLogin,
} from './support/fixtures.js';
import type { TestUser } from './support/fixtures.js';
import {
  closeTestApp,
  createTestApp,
  resetDatabase,
} from './support/test-app.js';

/** Os avisos do perfil de avaliador: fila e envio, com o EmailSender falso. */
describe('Avisos do perfil de avaliador (e2e)', () => {
  const clock = new FakeClock();
  const sender = new FakeEmailSender();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let dispatch: EmailDispatchService;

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
    dispatch = app.get(EmailDispatchService);
  });

  beforeEach(async () => {
    clock.set('2030-01-01T12:00:00.000Z');
    sender.reset();
    await resetDatabase(app);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  async function admin(
    email: string,
    options: { emailVerified?: boolean } = {},
  ): Promise<TestUser> {
    const user = await registerAndLogin(app, email, 'Ana Admin', options);
    await prisma.user.update({
      where: { id: user.id },
      data: { roles: ['USER', 'ADMIN'] },
    });
    return user;
  }

  async function createProfile(user: TestUser): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/inspectors/me')
      .set('Authorization', `Bearer ${user.token}`)
      .send(inspectorProfilePayload)
      .expect(201);
    return (res.body as { id: string }).id;
  }

  const inspectorUser = () =>
    registerAndLogin(app, 'avaliador@x.com', 'Ivo Avaliador');

  const queue = () =>
    prisma.emailMessage.findMany({
      select: {
        kind: true,
        status: true,
        userId: true,
        appointmentId: true,
        createdAt: true,
      },
      orderBy: { userId: 'asc' },
    });

  const run = () => dispatch.dispatchDue(clock.now());

  const verifiedNotice = (userId: string) =>
    enqueueEmail(
      prisma,
      { kind: 'INSPECTOR_PROFILE_VERIFIED', userId },
      clock.now(),
    );

  it('o perfil criado grava um aviso para cada administrador com o e-mail confirmado', async () => {
    const first = await admin('admin1@x.com');
    const second = await admin('admin2@x.com');
    await admin('sem-confirmar@x.com', { emailVerified: false });
    await registerAndLogin(app, 'comum@x.com');

    await createProfile(await inspectorUser());

    expect(await queue()).toEqual(
      [first.id, second.id].sort().map((userId) => ({
        kind: 'INSPECTOR_PROFILE_PENDING',
        status: 'PENDING',
        userId,
        appointmentId: null,
        createdAt: clock.now(),
      })),
    );
  });

  it('sem administrador, o perfil é criado do mesmo jeito e nada entra na fila', async () => {
    await createProfile(await inspectorUser());

    expect(await prisma.inspectorProfile.count()).toBe(1);
    expect(await queue()).toEqual([]);
  });

  it('envia o aviso de perfil novo ao administrador, mesmo com o perfil já conferido', async () => {
    await admin('admin@x.com');
    const profileId = await createProfile(await inspectorUser());
    await prisma.inspectorProfile.update({
      where: { id: profileId },
      data: { verified: true },
    });

    await expect(run()).resolves.toBe(1);

    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]).toMatchObject({
      to: 'admin@x.com',
      subject: 'Novo perfil de avaliador para conferir',
    });
    expect(sender.sent[0].text).toContain('http://web.test/admin/avaliadores');
  });

  it('envia o aviso de verificado ao avaliador que continua verificado', async () => {
    const inspector = await inspectorUser();
    const profileId = await createProfile(inspector);
    await prisma.inspectorProfile.update({
      where: { id: profileId },
      data: { verified: true },
    });
    await verifiedNotice(inspector.id);

    await expect(run()).resolves.toBe(1);

    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]).toMatchObject({
      to: 'avaliador@x.com',
      subject: 'Seu perfil de avaliador foi verificado',
    });
    expect(sender.sent[0].text).toContain('http://web.test/perfil-avaliador');
  });

  it('não envia o aviso de verificado se o perfil não está mais verificado', async () => {
    const inspector = await inspectorUser();
    await createProfile(inspector);
    await verifiedNotice(inspector.id);

    await expect(run()).resolves.toBe(0);

    expect(sender.sent).toEqual([]);
    expect(await queue()).toMatchObject([{ status: 'SKIPPED' }]);
  });

  it('nenhum dos dois avisos leva nome, e-mail ou endereço de alguém', async () => {
    await admin('admin@x.com');
    const inspector = await inspectorUser();
    const profileId = await createProfile(inspector);
    await prisma.inspectorProfile.update({
      where: { id: profileId },
      data: { verified: true },
    });
    await verifiedNotice(inspector.id);

    await run();

    expect(sender.sent).toHaveLength(2);
    for (const email of sender.sent) {
      const content = `${email.subject}\n${email.text}\n${email.html}`;
      for (const secret of [
        'Ana',
        'Ivo',
        '@x.com',
        'Rua das Oficinas',
        'Galpão',
        'Centro',
        'Barretos',
        '14780',
      ]) {
        expect(content).not.toContain(secret);
      }
    }
  });
});
