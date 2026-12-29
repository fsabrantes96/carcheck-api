import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PersonalDataModule } from '../personal-data/personal-data.module.js';
import { SmsModule } from '../sms/sms.module.js';
import { PhoneController } from './phone.controller.js';
import { PhoneService } from './phone.service.js';

@Module({
  imports: [AuthModule, PersonalDataModule, SmsModule],
  controllers: [PhoneController],
  providers: [PhoneService],
})
export class PhoneModule {}
