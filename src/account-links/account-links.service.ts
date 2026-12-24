import { Inject, Injectable } from '@nestjs/common';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Pedido e confirmação dos links da conta. */
@Injectable()
export class AccountLinksService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Pede um link novo de confirmação de e-mail. */
  requestEmailVerification(_userId: string): Promise<void> {
    return Promise.resolve();
  }

  /** Confirma o e-mail pelo código do link. */
  confirmEmailVerification(_token: string): Promise<void> {
    return Promise.resolve();
  }
}
