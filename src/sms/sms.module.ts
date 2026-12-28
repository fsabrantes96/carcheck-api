import { Module } from '@nestjs/common';
import { SMS_CONFIG, SmsConfigModule } from '../config/sms-config.js';
import type { SmsConfig } from '../config/sms-config.js';
import { EMAIL_SENDER } from '../email/email-sender.js';
import type { EmailSender } from '../email/email-sender.js';
import { EmailModule } from '../email/email.module.js';
import { SimulatedSmsSender } from './simulated-sms-sender.js';
import { SMS_SENDER } from './sms-sender.js';
import type { SmsSender } from './sms-sender.js';

@Module({
  imports: [EmailModule, SmsConfigModule],
  providers: [
    {
      provide: SMS_SENDER,
      inject: [SMS_CONFIG, EMAIL_SENDER],
      useFactory: (config: SmsConfig, email: EmailSender): SmsSender | null =>
        config.provider === 'simulated' ? new SimulatedSmsSender(email) : null,
    },
  ],
  exports: [SMS_SENDER],
})
export class SmsModule {}
