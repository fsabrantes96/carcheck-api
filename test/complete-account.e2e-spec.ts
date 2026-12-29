import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { CLOCK } from '../src/common/clock/clock.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SMS_SENDER } from '../src/sms/sms-sender.js';
import { FakeClock } from './support/fake-clock.js';
import { FakeSmsSender } from './support/fake-sms-sender.js';
import { completeAccount, registerAndLogin } from './support/fixtures.js';
import type { TestUser } from './support/fixtures.js';
import {
  closeTestApp,
  createTestApp,
  resetDatabase,
} from './support/test-app.js';

const START = '2030-01-01T12:00:00.000Z';

/** A conta completa: CPF, data de nascimento e celular confirmado. */
describe('Conta completa (e2e)', () => {
  const clock = new FakeClock();
  const sms = new FakeSmsSender();
  let app: INestApplication<App>;
  let prisma: PrismaService;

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
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  const server = () => request(app.getHttpServer());
  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });

  type State = 'sem nada' | 'só com o CPF' | 'só com o celular' | 'completa';

  /** Conta com o e-mail confirmado no estado pedido. */
  async function account(
    state: State,
    email = 'maria@x.com',
  ): Promise<TestUser> {
    const user = await registerAndLogin(app, email, 'Maria', {
      accountComplete: false,
    });
    if (state === 'sem nada') return user;
    await completeAccount(app, user.id);
    const where = { userId: user.id };
    if (state === 'só com o CPF') await prisma.accountPhone.delete({ where });
    if (state === 'só com o celular') {
      await prisma.personalData.delete({ where });
    }
    return user;
  }

  const accountComplete = async (user: TestUser) =>
    (await server().get('/auth/me').set(auth(user)).expect(200)).body
      .accountComplete as unknown;

  describe('accountComplete no GET /auth/me', () => {
    it.each<[State, boolean]>([
      ['sem nada', false],
      ['só com o CPF', false],
      ['só com o celular', false],
      ['completa', true],
    ])('conta %s: %s', async (state, expected) => {
      const user = await account(state);

      expect(await accountComplete(user)).toBe(expected);
    });

    it('não considera o e-mail', async () => {
      const user = await registerAndLogin(app, 'nova@x.com', 'Nina', {
        emailVerified: false,
      });
      await completeAccount(app, user.id);

      expect(await accountComplete(user)).toBe(true);
    });
  });
});
