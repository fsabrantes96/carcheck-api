import { Inject, Injectable } from '@nestjs/common';
import { EMAIL_CONFIG } from '../config/email-config.js';
import type { EmailConfig } from '../config/email-config.js';
import { EMAIL_SENDER } from '../email/email-sender.js';
import type { EmailSender } from '../email/email-sender.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Envia os links da conta. Quem agenda é o AccountLinkDispatchCron. */
@Injectable()
export class AccountLinkDispatchService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_CONFIG) private readonly config: EmailConfig,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
  ) {}

  /** @returns quantos e-mails foram enviados */
  dispatchDue(_now: Date): Promise<number> {
    return Promise.resolve(0);
  }
}
