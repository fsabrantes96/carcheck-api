import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { AccountLinkDispatchService } from './account-link-dispatch.service.js';

/** Nome do cron no SchedulerRegistry. */
export const ACCOUNT_LINK_DISPATCH_CRON = 'account-links.dispatch-due';

/**
 * Agenda o envio dos links a cada 10 segundos, porque quem se cadastrou ou
 * esqueceu a senha está esperando na tela. A regra está no
 * AccountLinkDispatchService. Cada instância da API roda o próprio cron, o que
 * é seguro pelo SKIP LOCKED.
 */
@Injectable()
export class AccountLinkDispatchCron {
  private readonly logger = new Logger(AccountLinkDispatchCron.name);
  /** Execução em andamento nesta instância: a próxima é pulada. */
  private running = false;

  constructor(
    private readonly dispatch: AccountLinkDispatchService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Cron(CronExpression.EVERY_10_SECONDS, { name: ACCOUNT_LINK_DISPATCH_CRON })
  async run(): Promise<void> {
    if (this.running) {
      // Avisa: uma execução presa não pode parar o envio em silêncio.
      this.logger.warn(
        'Execução anterior do envio de links ainda em andamento; esta foi pulada',
      );
      return;
    }
    this.running = true;
    try {
      const count = await this.dispatch.dispatchDue(this.clock.now());
      if (count > 0) this.logger.log(`${count} link(s) enviado(s)`);
    } catch (error) {
      // Nunca derruba a aplicação: registra e tenta de novo na próxima vez.
      this.logger.error(
        'Falha ao enviar os links pendentes',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.running = false;
    }
  }
}
