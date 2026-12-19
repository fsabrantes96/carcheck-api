import { applyDecorators } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';
import {
  APPOINTMENTS_DATE_TIME_MAX_LENGTH,
  APPOINTMENTS_PAGE_MAX,
  PAGE_LIMIT_DEFAULT,
  PAGE_LIMIT_MAX,
  PAGE_LIMIT_MIN,
  PAGE_MIN,
} from '../../common/limits.js';
import { AppointmentStatus } from '../../generated/prisma/client.js';
import { AppointmentSort } from '../appointment-sort.js';
import type { Participant } from '../appointments.state-machine.js';

const PARTICIPANTS: Participant[] = ['BUYER', 'SELLER', 'INSPECTOR'];

/**
 * Formato fechado de startsFrom e startsBefore: segundos obrigatórios (o
 * date-time do Swagger), ano de 1900 a 2099 (fora disso o Postgres poderia
 * receber uma data que não aceita) e nada de semana ou dia ordinal, que o
 * Date não entende. O padrão já limita o texto a
 * APPOINTMENTS_DATE_TIME_MAX_LENGTH caracteres.
 */
const DATE_TIME_PATTERN =
  /^(19|20)\d{2}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{3})?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

/** Um limite do período: o mesmo formato nos dois parâmetros. */
function PeriodBoundField(name: string, rule: string) {
  return applyDecorators(
    ApiPropertyOptional({
      type: 'string',
      format: 'date-time',
      example: '2026-12-21T00:00:00-03:00',
      maxLength: APPOINTMENTS_DATE_TIME_MAX_LENGTH,
      pattern: DATE_TIME_PATTERN.source,
      description: `${rule} Data e hora com fuso: aaaa-mm-ddThh:mm:ss (.sss opcional), terminada em Z ou ±hh:mm, com ano de 1900 a 2099. Na URL, o + do fuso vai codificado como %2B (sem isso vira espaço e responde 400)`,
    }),
    IsOptional(),
    Matches(DATE_TIME_PATTERN, {
      message: `${name} precisa estar no formato aaaa-mm-ddThh:mm:ss (.sss opcional) com fuso Z ou ±hh:mm, com ano de 1900 a 2099`,
    }),
    IsISO8601(
      { strict: true },
      { message: `${name} precisa ser uma data que existe` },
    ),
  );
}

export class ListAppointmentsQueryDto {
  @ApiPropertyOptional({
    enum: PARTICIPANTS,
    enumName: 'AppointmentParticipant',
    description: 'Só os agendamentos em que você tem este papel',
  })
  @IsOptional()
  @IsIn(PARTICIPANTS)
  as?: Participant;

  @ApiPropertyOptional({
    enum: AppointmentStatus,
    enumName: 'AppointmentStatus',
  })
  @IsOptional()
  @IsEnum(AppointmentStatus)
  status?: AppointmentStatus;

  @PeriodBoundField(
    'startsFrom',
    'Só os agendamentos que começam (startsAt) neste instante ou depois.',
  )
  startsFrom?: string;

  @PeriodBoundField(
    'startsBefore',
    'Só os agendamentos que começam (startsAt) antes deste instante. Com startsFrom, precisa ser posterior a ele.',
  )
  startsBefore?: string;

  @ApiPropertyOptional({
    enum: AppointmentSort,
    enumName: 'AppointmentSort',
    default: AppointmentSort.RECENT,
    description:
      'Ordem da lista: RECENT traz os pedidos criados mais recentemente primeiro; STARTS_AT_ASC ordena pelo horário da avaliação (startsAt), do mais cedo ao mais tarde',
  })
  @IsOptional()
  @IsEnum(AppointmentSort)
  sort?: AppointmentSort = AppointmentSort.RECENT;

  // Teto evita skip fora da faixa (page=1e20 virava 500). 10000 × 50 itens
  // cobre de sobra a lista de um usuário.
  @ApiPropertyOptional({
    type: 'integer',
    default: PAGE_MIN,
    minimum: PAGE_MIN,
    maximum: APPOINTMENTS_PAGE_MAX,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(PAGE_MIN)
  @Max(APPOINTMENTS_PAGE_MAX)
  page: number = PAGE_MIN;

  @ApiPropertyOptional({
    type: 'integer',
    default: PAGE_LIMIT_DEFAULT,
    minimum: PAGE_LIMIT_MIN,
    maximum: PAGE_LIMIT_MAX,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(PAGE_LIMIT_MIN)
  @Max(PAGE_LIMIT_MAX)
  limit: number = PAGE_LIMIT_DEFAULT;
}
