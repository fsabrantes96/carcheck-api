import { FakeClock } from '../../test/support/fake-clock.js';
import type { BusinessRules } from '../config/business-rules.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ListAvailableSlotsQueryDto } from './dto/list-available-slots-query.dto.js';
import { InspectorAvailabilityService } from './inspector-availability.service.js';

/**
 * Duração de 90 minutos e antecedência 0, que o e2e (60 minutos e 48h) não
 * consegue variar. Os esperados são instantes UTC escritos à mão: segunda-feira,
 * 2030-01-07, 08:00 em Brasília (-03:00) é 11:00Z.
 */
describe('InspectorAvailabilityService', () => {
  const NOW = '2030-01-07T11:00:00.000Z';
  const PROFILE = {
    userId: 'user-1',
    basePriceCents: 15000,
    city: 'Barretos',
    state: 'SP',
    addressStreet: 'Rua das Oficinas',
    addressNumber: '123',
    addressComplement: null,
    addressNeighborhood: 'Centro',
    addressZipCode: '14780000',
  };
  const RULES: BusinessRules = {
    platformFeeBps: 1000,
    minInspectionPriceCents: 5000,
    appointmentDurationMinutes: 90,
    appointmentMinNoticeHours: 0,
  };
  const ALL_STARTS = [
    '2030-01-07T11:00:00.000Z',
    '2030-01-07T12:30:00.000Z',
    '2030-01-07T14:00:00.000Z',
    '2030-01-07T15:30:00.000Z',
    '2030-01-07T17:00:00.000Z',
    '2030-01-07T18:30:00.000Z',
  ];

  let clock: FakeClock;
  let findProfile: ReturnType<typeof vi.fn>;
  let findBusy: ReturnType<typeof vi.fn>;
  let service: InspectorAvailabilityService;

  beforeEach(() => {
    clock = new FakeClock(NOW);
    findProfile = vi.fn().mockResolvedValue(PROFILE);
    findBusy = vi.fn().mockResolvedValue([]);
    const prisma = {
      inspectorProfile: { findFirst: findProfile },
      appointment: { findMany: findBusy },
    } as unknown as PrismaService;
    service = new InspectorAvailabilityService(prisma, RULES, clock);
  });

  function query(days = 1): ListAvailableSlotsQueryDto {
    return Object.assign(new ListAvailableSlotsQueryDto(), { days });
  }

  async function starts(days = 1): Promise<string[]> {
    const res = await service.listAvailableSlots('profile-1', query(days));
    return res.slots.map((slot) => slot.startsAt);
  }

  it('sem ocupação: os seis horários de 90 minutos, e o último termina às 20:00Z', async () => {
    const res = await service.listAvailableSlots('profile-1', query());

    expect({
      starts: res.slots.map((slot) => slot.startsAt),
      lastEnd: res.slots.at(-1)?.endsAt,
    }).toEqual({ starts: ALL_STARTS, lastEnd: '2030-01-07T20:00:00.000Z' });
  });

  it('a consulta de ocupação cobre o intervalo por sobreposição, do avaliador certo', async () => {
    await starts();

    expect(findBusy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          inspectorUserId: 'user-1',
          startsAt: { lt: new Date('2030-01-07T20:00:00.000Z') },
          endsAt: { gt: new Date('2030-01-07T11:00:00.000Z') },
        }),
        select: { startsAt: true, endsAt: true },
      }),
    );
  });

  it('um agendamento de 14:00Z a 15:30Z tira só o horário das 14:00Z', async () => {
    findBusy.mockResolvedValue([
      {
        startsAt: new Date('2030-01-07T14:00:00.000Z'),
        endsAt: new Date('2030-01-07T15:30:00.000Z'),
      },
    ]);

    expect(await starts()).toEqual(
      ALL_STARTS.filter((start) => start !== '2030-01-07T14:00:00.000Z'),
    );
  });

  it('com o relógio um milissegundo depois, o horário das 11:00Z sai e os outros cinco ficam', async () => {
    clock.set('2030-01-07T11:00:00.001Z');

    expect(await starts()).toEqual(ALL_STARTS.slice(1));
  });
});
