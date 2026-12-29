import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import {
  PERSONAL_DATA_CONFIG,
  PersonalDataConfigModule,
} from '../config/personal-data-config.js';
import type { PersonalDataConfig } from '../config/personal-data-config.js';
import { PersonalDataCrypto } from './personal-data-crypto.js';
import { PersonalDataController } from './personal-data.controller.js';
import { PersonalDataService } from './personal-data.service.js';

@Module({
  imports: [AuthModule, PersonalDataConfigModule],
  controllers: [PersonalDataController],
  providers: [
    PersonalDataService,
    {
      provide: PersonalDataCrypto,
      inject: [PERSONAL_DATA_CONFIG],
      useFactory: (config: PersonalDataConfig) =>
        new PersonalDataCrypto(config.key),
    },
  ],
  // O celular usa as subchaves dele, com a mesma chave.
  exports: [PersonalDataCrypto],
})
export class PersonalDataModule {}
