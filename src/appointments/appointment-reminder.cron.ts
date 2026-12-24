import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { AppointmentReminderService } from './appointment-reminder.service.js';

/** Nome do cron no SchedulerRegistry. */
export const APPOINTMENT_REMINDER_CRON = 'appointments.remind-upcoming';

/** Agenda o lembrete a cada minuto. */
@Injectable()
export class AppointmentReminderCron {
  constructor(
    private readonly reminder: AppointmentReminderService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: APPOINTMENT_REMINDER_CRON })
  run(): Promise<void> {
    void this.reminder;
    void this.clock;
    return Promise.resolve();
  }
}
