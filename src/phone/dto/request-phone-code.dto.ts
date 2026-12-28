import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ValidateBy } from 'class-validator';
import { PHONE_MAX_LENGTH } from '../../common/limits.js';
import { INVALID_PHONE_MESSAGE, normalizePhone } from '../phone.js';

// Um validador só, para o erro ter uma mensagem só. O normalizePhone já limita
// o tamanho, por isso não há @MaxLength.
export class RequestPhoneCodeDto {
  @ApiProperty({
    example: '(15) 99999-1234',
    description:
      'Celular brasileiro: DDD e 9 dígitos começados por 9, com ou sem espaços, parênteses, hífen e +55',
    maxLength: PHONE_MAX_LENGTH,
  })
  // O que não é celular vira '', para um valor cru como 55 + DDD + número, sem
  // o +, não passar pelo validador.
  @Transform(({ value }: { value: unknown }) => normalizePhone(value) ?? '')
  @ValidateBy({
    name: 'isBrazilianMobile',
    validator: {
      validate: (value) => typeof value === 'string' && value !== '',
      defaultMessage: () => INVALID_PHONE_MESSAGE,
    },
  })
  phone: string;
}
