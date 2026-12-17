import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  assertInspectorBookable,
  schedulingWindow,
  schedulingWindowViolation,
  slotOccupancyWhere,
} from '../appointments/appointment-slots.js';
import { MAX_ADVANCE_DAYS } from '../appointments/appointments.constants.js';
import { MEETING_PLACE_SELECT } from '../appointments/meeting-place.js';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import { addDays, zonedDayOf } from '../common/time/zoned-time.js';
import { BUSINESS_RULES } from '../config/business-rules.js';
import type { BusinessRules } from '../config/business-rules.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AvailableSlotsResponseDto } from './dto/available-slots-response.dto.js';
import type { ListAvailableSlotsQueryDto } from './dto/list-available-slots-query.dto.js';
import { SCHEDULE_TIME_ZONE, slotsForDay } from './inspector-schedule.js';
import type { ScheduleSlot } from './inspector-schedule.js';

/**
 * Horários livres de um avaliador (docs/appointments-design.md, seção 12): a
 * grade do dia menos o que o pedido recusaria. A janela, a ocupação e a
 * checagem do perfil são as mesmas funções do POST /appointments
 * (appointment-slots.ts), para a lista e o pedido nunca discordarem.
 */
@Injectable()
export class InspectorAvailabilityService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(BUSINESS_RULES) private readonly rules: BusinessRules,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async listAvailableSlots(
    profileId: string,
    query: ListAvailableSlotsQueryDto,
  ): Promise<AvailableSlotsResponseDto> {
    // O relógio é lido uma vez: janela e ocupação usam o mesmo instante.
    const now = this.clock.now();

    // Mesmas condições do POST /appointments para o perfil: verificado (404),
    // depois preço e endereço (409), nessa ordem.
    const profile = await this.prisma.inspectorProfile.findFirst({
      where: { id: profileId, verified: true },
      select: {
        userId: true,
        basePriceCents: true,
        ...MEETING_PLACE_SELECT,
      },
    });
    if (!profile) {
      throw new NotFoundException(
        withCode(ErrorCode.INSPECTOR_NOT_FOUND, 'Avaliador não encontrado'),
      );
    }
    assertInspectorBookable(profile, this.rules.minInspectionPriceCents);

    // Os dias possíveis são datas no fuso da grade, não em UTC.
    const window = schedulingWindow(now, this.rules.appointmentMinNoticeHours);
    const firstDay = zonedDayOf(window.earliest, SCHEDULE_TIME_ZONE);
    const lastDay = zonedDayOf(window.latest, SCHEDULE_TIME_ZONE);
    // Datas aaaa-mm-dd comparam como texto.
    if (query.from !== undefined && query.from > lastDay) {
      throw new BadRequestException(
        withCode(
          ErrorCode.INVALID_SCHEDULE,
          `from está além do horizonte de ${MAX_ADVANCE_DAYS} dias`,
        ),
      );
    }
    const from =
      query.from !== undefined && query.from > firstDay ? query.from : firstDay;
    const lastRequested = addDays(from, query.days - 1);
    const to = lastRequested < lastDay ? lastRequested : lastDay;

    const candidates: ScheduleSlot[] = [];
    for (let day = from; day <= to; day = addDays(day, 1)) {
      for (const slot of slotsForDay(
        day,
        this.rules.appointmentDurationMinutes,
      )) {
        if (schedulingWindowViolation(window, slot.startsAt) === null)
          candidates.push(slot);
      }
    }

    const slots = await this.freeSlots(profile.userId, candidates, now);
    return {
      timeZone: SCHEDULE_TIME_ZONE,
      from,
      to,
      slots: slots.map((slot) => ({
        startsAt: slot.startsAt.toISOString(),
        endsAt: slot.endsAt.toISOString(),
      })),
    };
  }

  /**
   * Tira dos horários os que se sobrepõem a um agendamento que ocupa o
   * horário do avaliador. Uma consulta só, por sobreposição com o intervalo
   * (e não por início dentro dele): um agendamento fora da grade, como o das
   * 7h30, ainda tira o das 8h.
   */
  private async freeSlots(
    inspectorUserId: string,
    candidates: ScheduleSlot[],
    now: Date,
  ): Promise<ScheduleSlot[]> {
    if (candidates.length === 0) return [];

    const rangeStart = candidates[0].startsAt;
    const rangeEnd = candidates[candidates.length - 1].endsAt;
    const busy = await this.prisma.appointment.findMany({
      where: {
        inspectorUserId,
        startsAt: { lt: rangeEnd },
        endsAt: { gt: rangeStart },
        ...slotOccupancyWhere(now),
      },
      select: { startsAt: true, endsAt: true },
    });

    return candidates.filter(
      (slot) =>
        !busy.some(
          (each) => each.startsAt < slot.endsAt && each.endsAt > slot.startsAt,
        ),
    );
  }
}
