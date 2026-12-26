import { Inject, Injectable } from '@nestjs/common';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Pedido e uso do link da senha esquecida. */
@Injectable()
export class PasswordResetService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  request(_email: string): Promise<void> {
    return Promise.resolve();
  }

  reset(_token: string, _password: string): Promise<void> {
    return Promise.resolve();
  }
}
