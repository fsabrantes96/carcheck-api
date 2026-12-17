import { BadRequestException, ConflictException } from '@nestjs/common';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  EXPIRING_SLOT_STATUSES,
  MAX_ADVANCE_DAYS,
  PERMANENT_SLOT_STATUSES,
} from './appointments.constants.js';
import { meetingPlaceFrom } from './meeting-place.js';
import type { MeetingPlace } from './meeting-place.js';

/*
 * Regras de horário e de disponibilidade do avaliador, compartilhadas entre
 * o pedido (POST /appointments) e a lista de horários livres: as duas leem
 * daqui, para nunca discordarem (docs/appointments-design.md, seção 12).
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** O primeiro e o último instante em que um pedido é aceito. */
export function schedulingWindow(
  now: Date,
  minNoticeHours: number,
): { earliest: Date; latest: Date } {
  return {
    earliest: new Date(now.getTime() + minNoticeHours * HOUR_MS),
    latest: new Date(now.getTime() + MAX_ADVANCE_DAYS * DAY_MS),
  };
}

/**
 * Onde o início cai em relação à janela: antes da antecedência mínima, depois
 * do horizonte, ou dentro (null). É a única comparação: o pedido e a lista de
 * horários livres usam esta função.
 */
export function schedulingWindowViolation(
  window: { earliest: Date; latest: Date },
  startsAt: Date,
): 'TOO_SOON' | 'TOO_FAR' | null {
  if (startsAt.getTime() < window.earliest.getTime()) return 'TOO_SOON';
  if (startsAt.getTime() > window.latest.getTime()) return 'TOO_FAR';
  return null;
}

/** 400 se o início não respeitar a antecedência mínima ou o horizonte de 60 dias. */
export function assertSchedulingWindow(
  now: Date,
  startsAt: Date,
  minNoticeHours: number,
): void {
  const violation = schedulingWindowViolation(
    schedulingWindow(now, minNoticeHours),
    startsAt,
  );
  if (violation === 'TOO_SOON') {
    throw new BadRequestException(
      withCode(
        ErrorCode.INVALID_SCHEDULE,
        minNoticeHours === 0
          ? 'O horário do agendamento precisa estar no futuro'
          : `O agendamento precisa de pelo menos ${minNoticeHours} ${minNoticeHours === 1 ? 'hora' : 'horas'} de antecedência`,
      ),
    );
  }
  if (violation === 'TOO_FAR') {
    throw new BadRequestException(
      withCode(
        ErrorCode.INVALID_SCHEDULE,
        `O agendamento pode ser feito com no máximo ${MAX_ADVANCE_DAYS} dias de antecedência`,
      ),
    );
  }
}

/**
 * Condição de status de um agendamento que ocupa o horário do avaliador:
 * ACCEPTED e PAID sempre; AWAITING_PAYMENT só se não venceu. É a checagem
 * branda do pedido; a garantia é a exclusion constraint.
 */
export function slotOccupancyWhere(now: Date): Prisma.AppointmentWhereInput {
  return {
    OR: [
      { status: { in: PERMANENT_SLOT_STATUSES } },
      {
        status: { in: EXPIRING_SLOT_STATUSES },
        expiresAt: { gt: now },
      },
    ],
  };
}

/** O que a regra do avaliador lê do perfil. */
type BookableProfile = Parameters<typeof meetingPlaceFrom>[0] & {
  basePriceCents: number;
};

/**
 * 409 se o avaliador não pode receber pedido por causa do perfil: primeiro o
 * preço abaixo do mínimo (INSPECTOR_UNAVAILABLE), depois a falta de endereço
 * (INSPECTOR_ADDRESS_MISSING). Devolve o local da avaliação já montado.
 */
export function assertInspectorBookable(
  profile: BookableProfile,
  minInspectionPriceCents: number,
): MeetingPlace {
  if (profile.basePriceCents < minInspectionPriceCents) {
    throw new ConflictException(
      withCode(
        ErrorCode.INSPECTOR_UNAVAILABLE,
        'Este avaliador está indisponível no momento',
      ),
    );
  }
  const meetingPlace = meetingPlaceFrom(profile);
  if (!meetingPlace) {
    throw new ConflictException(
      withCode(
        ErrorCode.INSPECTOR_ADDRESS_MISSING,
        'Este avaliador ainda não cadastrou o endereço da avaliação',
      ),
    );
  }
  return meetingPlace;
}
