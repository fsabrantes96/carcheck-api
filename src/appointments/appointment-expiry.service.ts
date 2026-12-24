import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { dueWhere } from './appointment-deadlines.js';
import { expireAndNotify } from './appointment-ended-notices.js';

/**
 * Expira os agendamentos vencidos (EXPIRE do SYSTEM, desenho seção 4). É a
 * regra; quem agenda a execução é o AppointmentExpiryCron.
 */
@Injectable()
export class AppointmentExpiryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Um único updateManyAndReturn com a condição completa no where (estado
   * expirável E `expiresAt <= now`), sem ler antes: se alguém agir no mesmo
   * instante, só uma das gravações vence, e um estado que já mudou nunca é
   * sobrescrito. Os avisos entram na fila na mesma transação. Idempotente:
   * rodar de novo com o mesmo `now` devolve 0.
   *
   * @returns quantos agendamentos foram expirados
   */
  expireDue(now: Date): Promise<number> {
    return expireAndNotify(this.prisma, dueWhere(now), now);
  }
}
