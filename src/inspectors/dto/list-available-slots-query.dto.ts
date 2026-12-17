import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsISO8601,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';
import {
  AVAILABLE_SLOTS_DAYS_DEFAULT,
  AVAILABLE_SLOTS_DAYS_MAX,
  AVAILABLE_SLOTS_DAYS_MIN,
  AVAILABLE_SLOTS_FROM_LENGTH,
} from '../../common/limits.js';

/** Regra dos parâmetros para as descrições do 400 no Swagger. */
export const AVAILABLE_SLOTS_QUERY_RULE = `from no formato aaaa-mm-dd e com uma data que existe, e days de ${AVAILABLE_SLOTS_DAYS_MIN} a ${AVAILABLE_SLOTS_DAYS_MAX}`;

/** Formato de `from`: o mesmo no validador e no contrato do Swagger. */
const FROM_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class ListAvailableSlotsQueryDto {
  @ApiPropertyOptional({
    type: 'string',
    format: 'date',
    example: '2030-01-07',
    maxLength: AVAILABLE_SLOTS_FROM_LENGTH,
    pattern: FROM_PATTERN.source,
    description:
      'Primeiro dia da consulta (aaaa-mm-dd), no horário de Brasília. Ausente ou antes do primeiro dia em que o pedido é possível, vale esse primeiro dia, e o intervalo inteiro anda junto. Depois do último dia possível (horizonte de 60 dias), é 400',
  })
  @IsOptional()
  // O padrão já limita o texto a AVAILABLE_SLOTS_FROM_LENGTH caracteres.
  @Matches(FROM_PATTERN, {
    message: 'from precisa estar no formato aaaa-mm-dd',
  })
  @IsISO8601(
    { strict: true },
    {
      message: 'from precisa ser uma data que existe, no formato aaaa-mm-dd',
    },
  )
  from?: string;

  @ApiPropertyOptional({
    type: 'integer',
    default: AVAILABLE_SLOTS_DAYS_DEFAULT,
    minimum: AVAILABLE_SLOTS_DAYS_MIN,
    maximum: AVAILABLE_SLOTS_DAYS_MAX,
    description:
      'Quantos dias consultar a partir de from. O intervalo termina no último dia possível quando passa do horizonte',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'days precisa ser um número inteiro' })
  @Min(AVAILABLE_SLOTS_DAYS_MIN, {
    message: `days precisa estar entre ${AVAILABLE_SLOTS_DAYS_MIN} e ${AVAILABLE_SLOTS_DAYS_MAX}`,
  })
  @Max(AVAILABLE_SLOTS_DAYS_MAX, {
    message: `days precisa estar entre ${AVAILABLE_SLOTS_DAYS_MIN} e ${AVAILABLE_SLOTS_DAYS_MAX}`,
  })
  days: number = AVAILABLE_SLOTS_DAYS_DEFAULT;
}
