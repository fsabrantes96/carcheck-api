import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CronExpression, SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import {
  ACCOUNT_LINK_DISPATCH_CRON,
  AccountLinkDispatchCron,
} from '../account-links/account-link-dispatch.cron.js';
import {
  AppointmentExpiryCron,
  APPOINTMENT_EXPIRY_CRON,
} from '../appointments/appointment-expiry.cron.js';
import { AppointmentExpiryModule } from '../appointments/appointment-expiry.module.js';
import { AppointmentExpiryService } from '../appointments/appointment-expiry.service.js';
import {
  APPOINTMENT_REMINDER_CRON,
  AppointmentReminderCron,
} from '../appointments/appointment-reminder.cron.js';
import { AppointmentReminderModule } from '../appointments/appointment-reminder.module.js';
import { AppointmentReminderService } from '../appointments/appointment-reminder.service.js';
import { ClockModule } from '../common/clock/clock.js';
import { validateEnv } from '../config/env.validation.js';
import {
  EMAIL_DISPATCH_CRON,
  EmailDispatchCron,
} from '../email/email-dispatch.cron.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { jobsModuleWhenEnabled } from './jobs.module.js';

/**
 * PrismaService falso e global: o teste não abre conexão com o banco. Se os
 * crons reais dispararem durante o teste (virada do minuto), não há nada a
 * expirar nem a lembrar.
 */
@Global()
@Module({
  providers: [
    {
      provide: PrismaService,
      useValue: {
        $transaction: vi.fn().mockResolvedValue(0),
        appointment: { findMany: vi.fn().mockResolvedValue([]) },
      },
    },
  ],
  exports: [PrismaService],
})
class FakePrismaModule {}

/**
 * Monta os módulos como o AppModule: o ConfigModule (com o validateEnv) é
 * importado antes, e a condição do ConditionalModule só é avaliada depois
 * de ele carregar as variáveis.
 */
async function compileWith(
  jobsEnabled: string | undefined,
): Promise<TestingModule> {
  vi.stubEnv('PLATFORM_FEE_BPS', '1000');
  vi.stubEnv('JOBS_ENABLED', jobsEnabled);
  return Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        validate: validateEnv,
      }),
      ClockModule,
      FakePrismaModule,
      AppointmentExpiryModule,
      AppointmentReminderModule,
      jobsModuleWhenEnabled(),
    ],
  }).compile();
}

describe('JobsModule (liga/desliga com JOBS_ENABLED)', () => {
  let moduleRef: TestingModule | undefined;

  afterEach(async () => {
    await moduleRef?.close();
    moduleRef = undefined;
    vi.unstubAllEnvs();
  });

  it('com JOBS_ENABLED=false, a classe do @Cron não existe e o AppointmentExpiryService existe', async () => {
    moduleRef = await compileWith('false');

    expect(() =>
      moduleRef!.get(AppointmentExpiryCron, { strict: false }),
    ).toThrow();
    expect(() =>
      moduleRef!.get(SchedulerRegistry, { strict: false }),
    ).toThrow();
    expect(
      moduleRef.get(AppointmentExpiryService, { strict: false }),
    ).toBeInstanceOf(AppointmentExpiryService);
  });

  it('com JOBS_ENABLED=true, registra o cron de expiração a cada minuto', async () => {
    moduleRef = await compileWith('true');
    await moduleRef.init();

    const registry = moduleRef.get(SchedulerRegistry, { strict: false });
    expect(
      moduleRef.get(AppointmentExpiryCron, { strict: false }),
    ).toBeInstanceOf(AppointmentExpiryCron);
    expect(registry.doesExist('cron', APPOINTMENT_EXPIRY_CRON)).toBe(true);
    expect(registry.getCronJob(APPOINTMENT_EXPIRY_CRON).cronTime.source).toBe(
      CronExpression.EVERY_MINUTE,
    );
  });

  it('com JOBS_ENABLED=true, registra o cron de envio de e-mails a cada minuto', async () => {
    moduleRef = await compileWith('true');
    await moduleRef.init();

    const registry = moduleRef.get(SchedulerRegistry, { strict: false });
    expect(registry.doesExist('cron', EMAIL_DISPATCH_CRON)).toBe(true);
    expect(registry.getCronJob(EMAIL_DISPATCH_CRON).cronTime.source).toBe(
      CronExpression.EVERY_MINUTE,
    );
  });

  it('com JOBS_ENABLED=false, a classe do cron de e-mails não existe', async () => {
    moduleRef = await compileWith('false');

    expect(() =>
      moduleRef!.get(EmailDispatchCron, { strict: false }),
    ).toThrow();
  });

  it('com JOBS_ENABLED=true, registra o cron do lembrete a cada minuto', async () => {
    moduleRef = await compileWith('true');
    await moduleRef.init();

    const registry = moduleRef.get(SchedulerRegistry, { strict: false });
    expect(registry.doesExist('cron', APPOINTMENT_REMINDER_CRON)).toBe(true);
    expect(registry.getCronJob(APPOINTMENT_REMINDER_CRON).cronTime.source).toBe(
      CronExpression.EVERY_MINUTE,
    );
  });

  it('com JOBS_ENABLED=false, a classe do cron do lembrete não existe', async () => {
    moduleRef = await compileWith('false');

    expect(() =>
      moduleRef!.get(AppointmentReminderCron, { strict: false }),
    ).toThrow();
    expect(
      moduleRef.get(AppointmentReminderService, { strict: false }),
    ).toBeInstanceOf(AppointmentReminderService);
  });

  it('com JOBS_ENABLED=true, registra o cron dos links da conta a cada 10 segundos', async () => {
    moduleRef = await compileWith('true');
    await moduleRef.init();

    const registry = moduleRef.get(SchedulerRegistry, { strict: false });
    expect(registry.doesExist('cron', ACCOUNT_LINK_DISPATCH_CRON)).toBe(true);
    expect(
      registry.getCronJob(ACCOUNT_LINK_DISPATCH_CRON).cronTime.source,
    ).toBe(CronExpression.EVERY_10_SECONDS);
  });

  it('com JOBS_ENABLED=false, a classe do cron dos links não existe', async () => {
    moduleRef = await compileWith('false');

    expect(() =>
      moduleRef!.get(AccountLinkDispatchCron, { strict: false }),
    ).toThrow();
  });

  it('com JOBS_ENABLED ausente, o cron é registrado (padrão true)', async () => {
    moduleRef = await compileWith(undefined);

    expect(
      moduleRef.get(AppointmentExpiryCron, { strict: false }),
    ).toBeInstanceOf(AppointmentExpiryCron);
  });
});
