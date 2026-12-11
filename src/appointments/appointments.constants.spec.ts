import { attempt } from '../../test/support/attempt.js';
import { AppointmentStatus } from '../generated/prisma/client.js';
import { LISTING_CANCELLABLE_STATUSES } from './appointments.constants.js';
import { decide } from './appointments.state-machine.js';
import type { Participant } from './appointments.state-machine.js';

const PARTICIPANTS: Participant[] = ['BUYER', 'SELLER', 'INSPECTOR'];

describe('LISTING_CANCELLABLE_STATUSES', () => {
  it('são exatamente os estados em que algum participante pode cancelar (a transição do anúncio cancela os mesmos)', async () => {
    const cancellable = Object.values(AppointmentStatus).filter((status) =>
      PARTICIPANTS.some((role) => decide(role, 'CANCEL', status).ok),
    );

    expect(
      await attempt(() => [...LISTING_CANCELLABLE_STATUSES].sort()),
    ).toEqual({ ok: true, value: [...cancellable].sort() });
  });
});
