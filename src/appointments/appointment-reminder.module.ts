import { Module } from '@nestjs/common';
import { AppointmentReminderService } from './appointment-reminder.service.js';

/**
 * Serviço do lembrete, sempre carregado (os testes o chamam direto). O cron
 * que o executa fica no JobsModule, que só entra com JOBS_ENABLED=true.
 */
@Module({
  providers: [AppointmentReminderService],
  exports: [AppointmentReminderService],
})
export class AppointmentReminderModule {}
