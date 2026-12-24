import type { AppointmentActor } from '../generated/prisma/client.js';
import type { Participant } from './appointments.state-machine.js';

/** O que de um agendamento encerrado decide quem é avisado. */
export interface EndedAppointment {
  endedBy: AppointmentActor;
  sellerAcceptedAt: Date | null;
  acceptedAt: Date | null;
}

export function endedNoticeRecipients(_ended: EndedAppointment): Participant[] {
  return [];
}
