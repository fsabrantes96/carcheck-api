import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

/** Lembrete das avaliações confirmadas que estão chegando. */
@Injectable()
export class AppointmentReminderService {
  constructor(private readonly prisma: PrismaService) {}

  enqueueDue(now: Date): Promise<number> {
    void this.prisma;
    void now;
    return Promise.resolve(0);
  }
}
