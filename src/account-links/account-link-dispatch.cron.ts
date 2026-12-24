import { Inject, Injectable } from '@nestjs/common';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { AccountLinkDispatchService } from './account-link-dispatch.service.js';

/** Nome do cron no SchedulerRegistry. */
export const ACCOUNT_LINK_DISPATCH_CRON = 'account-links.dispatch-due';

/** Agenda o envio dos links da conta. */
@Injectable()
export class AccountLinkDispatchCron {
  constructor(
    private readonly dispatch: AccountLinkDispatchService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  run(): Promise<void> {
    return Promise.resolve();
  }
}
