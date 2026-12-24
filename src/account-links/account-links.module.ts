import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AccountLinksController } from './account-links.controller.js';
import { AccountLinksService } from './account-links.service.js';

@Module({
  imports: [AuthModule],
  controllers: [AccountLinksController],
  providers: [AccountLinksService],
})
export class AccountLinksModule {}
