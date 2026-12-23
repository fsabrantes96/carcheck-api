import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { EmailDispatchService } from './email-dispatch.service.js';

/** Nome do cron no SchedulerRegistry. */
export const EMAIL_DISPATCH_CRON = 'email.dispatch-due';

/**
 * Agenda o envio a cada minuto. Só chama o serviço com a hora do CLOCK; a
 * regra está no EmailDispatchService.
 *
 * Cada instância da API roda o próprio cron. É seguro porque o serviço reserva
 * as mensagens com SKIP LOCKED antes de enviar.
 */
@Injectable()
export class EmailDispatchCron {
  private readonly logger = new Logger(EmailDispatchCron.name);
  /** Execução em andamento nesta instância: a próxima é pulada. */
  private running = false;

  constructor(
    private readonly dispatch: EmailDispatchService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: EMAIL_DISPATCH_CRON })
  async run(): Promise<void> {
    if (this.running) {
      // Avisa: uma execução presa não pode parar o envio em silêncio.
      this.logger.warn(
        'Execução anterior do envio de e-mails ainda em andamento; esta foi pulada',
      );
      return;
    }
    this.running = true;
    try {
      const count = await this.dispatch.dispatchDue(this.clock.now());
      if (count > 0) this.logger.log(`${count} e-mail(s) enviado(s)`);
    } catch (error) {
      // Nunca derruba a aplicação: registra e tenta de novo no próximo minuto.
      this.logger.error(
        'Falha ao enviar os e-mails pendentes',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.running = false;
    }
  }
}
