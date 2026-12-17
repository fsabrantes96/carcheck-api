import { ApiProperty } from '@nestjs/swagger';

/** Um horário livre do avaliador. */
export class AvailableSlotDto {
  @ApiProperty({
    type: 'string',
    format: 'date-time',
    example: '2030-01-07T11:00:00.000Z',
    description: 'Início, em ISO 8601 UTC',
  })
  startsAt: string;

  @ApiProperty({
    type: 'string',
    format: 'date-time',
    example: '2030-01-07T12:00:00.000Z',
    description: 'Fim, em ISO 8601 UTC',
  })
  endsAt: string;
}

/**
 * Horários livres de um avaliador. Só os livres: a resposta não diz quais
 * estão ocupados nem por quê.
 */
export class AvailableSlotsResponseDto {
  @ApiProperty({
    example: 'America/Sao_Paulo',
    description:
      'Fuso da grade (nome IANA). Os dias de from e to e as horas de atendimento são deste fuso',
  })
  timeZone: string;

  @ApiProperty({
    type: 'string',
    format: 'date',
    example: '2030-01-07',
    description: 'Primeiro dia efetivamente consultado (aaaa-mm-dd)',
  })
  from: string;

  @ApiProperty({
    type: 'string',
    format: 'date',
    example: '2030-01-13',
    description: 'Último dia efetivamente consultado, incluído (aaaa-mm-dd)',
  })
  to: string;

  @ApiProperty({
    type: AvailableSlotDto,
    isArray: true,
    description: 'Horários livres, do mais cedo ao mais tarde',
  })
  slots: AvailableSlotDto[];
}
