import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AccountLinksService } from './account-links.service.js';

@Module({
  imports: [AuthModule],
  providers: [AccountLinksService],
})
export class AccountLinksModule {}
