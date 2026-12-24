import type { AppointmentActor } from '../generated/prisma/client.js';
import type { Participant } from './appointments.state-machine.js';

/** O que de um agendamento encerrado decide quem é avisado. */
export interface EndedAppointment {
  endedBy: AppointmentActor;
  sellerAcceptedAt: Date | null;
  acceptedAt: Date | null;
}

/**
 * Quem é avisado de um cancelamento ou de um vencimento. O comprador, sempre; o
 * vendedor, se tinha aprovado o pedido; o avaliador, se tinha aceitado. Quem
 * cancelou não recebe. Um vencimento com o aceite já dado (etapa de pagamento)
 * não avisa ninguém.
 */
export function endedNoticeRecipients({
  endedBy,
  sellerAcceptedAt,
  acceptedAt,
}: EndedAppointment): Participant[] {
  if (endedBy === 'SYSTEM' && acceptedAt !== null) return [];

  const involved: Participant[] = ['BUYER'];
  if (sellerAcceptedAt !== null) involved.push('SELLER');
  if (acceptedAt !== null) involved.push('INSPECTOR');
  return involved.filter((participant) => participant !== endedBy);
}
