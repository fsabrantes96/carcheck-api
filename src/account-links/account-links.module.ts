import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AccountLinksController } from './account-links.controller.js';
import { AccountLinksService } from './account-links.service.js';
import { PasswordResetController } from './password-reset.controller.js';
import { PasswordResetService } from './password-reset.service.js';

@Module({
  imports: [AuthModule],
  controllers: [AccountLinksController, PasswordResetController],
  providers: [AccountLinksService, PasswordResetService],
})
export class AccountLinksModule {}
