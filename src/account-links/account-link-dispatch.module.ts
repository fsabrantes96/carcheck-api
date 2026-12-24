import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module.js';
import { AccountLinkDispatchService } from './account-link-dispatch.service.js';

/**
 * Serviço de envio dos links, sempre carregado (os testes o chamam direto). O
 * cron que o executa fica no JobsModule, que só entra com JOBS_ENABLED=true.
 * Fica fora do AccountLinksModule para o JobsModule não carregar o AuthModule.
 */
@Module({
  imports: [EmailModule],
  providers: [AccountLinkDispatchService],
  exports: [AccountLinkDispatchService],
})
export class AccountLinkDispatchModule {}
