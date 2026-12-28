import { ApiProperty } from '@nestjs/swagger';
import { ValidateBy } from 'class-validator';
import { PHONE_CODE_LENGTH } from '../../common/limits.js';
import { Trim } from '../../common/validation/trim.js';

export const INVALID_CODE_MESSAGE = 'Código inválido';

const CODE_PATTERN = `^\\d{${PHONE_CODE_LENGTH}}$`;
const CODE = new RegExp(CODE_PATTERN);

// Um validador só, que exige o tamanho exato: não há @MaxLength.
export class ConfirmPhoneDto {
  @ApiProperty({
    example: '123456',
    description: `Os ${PHONE_CODE_LENGTH} dígitos do SMS, em texto. Espaços nas pontas são ignorados`,
    maxLength: PHONE_CODE_LENGTH,
    pattern: CODE_PATTERN,
  })
  @Trim()
  @ValidateBy({
    name: 'isPhoneCode',
    validator: {
      validate: (value) => typeof value === 'string' && CODE.test(value),
      defaultMessage: () => INVALID_CODE_MESSAGE,
    },
  })
  code: string;
}
