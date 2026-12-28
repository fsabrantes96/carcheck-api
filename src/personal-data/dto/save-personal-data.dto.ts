import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ValidateBy } from 'class-validator';
import { BIRTH_DATE_LENGTH, CPF_MAX_LENGTH } from '../../common/limits.js';
import {
  BIRTH_DATE_MIN,
  INVALID_BIRTH_DATE_MESSAGE,
  isBirthDate,
} from '../birth-date.js';
import {
  CPF_INPUT_PATTERN,
  INVALID_CPF_MESSAGE,
  isValidCpf,
  normalizeCpf,
} from '../cpf.js';

// Um validador só por campo, para o erro ter uma mensagem só. Os dois já
// exigem o texto no tamanho exato, por isso não há @MaxLength.
export class SavePersonalDataDto {
  @ApiProperty({
    example: '123.456.789-09',
    description:
      '11 dígitos, com ou sem a pontuação 000.000.000-00, com os dígitos verificadores certos. Espaços nas pontas são ignorados',
    maxLength: CPF_MAX_LENGTH,
    pattern: CPF_INPUT_PATTERN,
  })
  @Transform(({ value }: { value: unknown }) => normalizeCpf(value))
  @ValidateBy({
    name: 'isCpf',
    validator: {
      validate: isValidCpf,
      defaultMessage: () => INVALID_CPF_MESSAGE,
    },
  })
  cpf: string;

  @ApiProperty({
    type: String,
    format: 'date',
    example: '1990-05-20',
    description: `aaaa-mm-dd, a partir de ${BIRTH_DATE_MIN} e não futura (o dia de hoje é o de Brasília)`,
    maxLength: BIRTH_DATE_LENGTH,
  })
  @ValidateBy({
    name: 'isBirthDate',
    validator: {
      validate: isBirthDate,
      defaultMessage: () => INVALID_BIRTH_DATE_MESSAGE,
    },
  })
  birthDate: string;
}
