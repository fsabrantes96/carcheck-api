import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from './prisma/prisma.module.js';
import { AccountLinkDispatchModule } from './account-links/account-link-dispatch.module.js';
import { AccountLinksModule } from './account-links/account-links.module.js';
import { AdminModule } from './admin/admin.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { BusinessRulesModule } from './config/business-rules.js';
import { validateEnv } from './config/env.validation.js';
import { PhotosConfigModule } from './config/photos-config.js';
import { SessionCookieConfigModule } from './config/session-cookie-config.js';
import { PhotosModule } from './photos/photos.module.js';
import { ClockModule } from './common/clock/clock.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { throttlerOptions } from './common/throttler/throttler.config.js';
import { AppointmentExpiryModule } from './appointments/appointment-expiry.module.js';
import { AppointmentReminderModule } from './appointments/appointment-reminder.module.js';
import { AppointmentsModule } from './appointments/appointments.module.js';
import { AuthModule } from './auth/auth.module.js';
import { EmailModule } from './email/email.module.js';
import { InspectorsModule } from './inspectors/inspectors.module.js';
import { jobsModuleWhenEnabled } from './jobs/jobs.module.js';
import { ListingsModule } from './listings/listings.module.js';
import { PersonalDataModule } from './personal-data/personal-data.module.js';
import { PhoneModule } from './phone/phone.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    BusinessRulesModule,
    PhotosConfigModule,
    SessionCookieConfigModule,
    ClockModule,
    ThrottlerModule.forRoot(throttlerOptions),
    PrismaModule,
    AuthModule,
    AccountLinksModule,
    AccountLinkDispatchModule,
    PersonalDataModule,
    PhoneModule,
    InspectorsModule,
    AdminModule,
    ListingsModule,
    PhotosModule,
    AppointmentsModule,
    AppointmentExpiryModule,
    AppointmentReminderModule,
    EmailModule,
    // Depois do ConfigModule: só entra com JOBS_ENABLED=true (padrão).
    jobsModuleWhenEnabled(),
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
