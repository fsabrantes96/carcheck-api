import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { AppointmentReminderService } from './appointment-reminder.service.js';

/** Nome do cron no SchedulerRegistry. */
export const APPOINTMENT_REMINDER_CRON = 'appointments.remind-upcoming';

/**
 * Agenda o lembrete a cada minuto. Só chama o serviço com a hora do CLOCK; a
 * regra está no AppointmentReminderService.
 *
 * Cada instância da API roda o próprio cron. É seguro porque a fila ignora o
 * aviso repetido (desenho, seção 4).
 */
@Injectable()
export class AppointmentReminderCron {
  private readonly logger = new Logger(AppointmentReminderCron.name);
  /** Execução em andamento nesta instância: a próxima é pulada. */
  private running = false;

  constructor(
    private readonly reminder: AppointmentReminderService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: APPOINTMENT_REMINDER_CRON })
  async run(): Promise<void> {
    if (this.running) {
      // Avisa: uma execução presa (ex.: consulta travada) não pode parar o job em silêncio.
      this.logger.warn(
        'Execução anterior dos lembretes ainda em andamento; esta foi pulada',
      );
      return;
    }
    this.running = true;
    try {
      const count = await this.reminder.enqueueDue(this.clock.now());
      if (count > 0) {
        this.logger.log(`Lembrete de ${count} avaliação(ões) posto na fila`);
      }
    } catch (error) {
      // Nunca derruba a aplicação: registra e tenta de novo no próximo minuto.
      this.logger.error(
        'Falha ao pôr os lembretes na fila',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.running = false;
    }
  }
}
