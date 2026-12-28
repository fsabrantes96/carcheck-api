import { ApiProperty } from '@nestjs/swagger';
import { maskPhone } from '../phone.js';

/** O celular confirmado da própria conta. Nunca sai inteiro. */
export class PhoneResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '(15) *****-1234',
    description:
      'Celular confirmado, com só o DDD e os quatro últimos dígitos à mostra; null sem celular confirmado',
  })
  phoneMasked: string | null;

  /** Recebe o celular normalizado. */
  static from(phone: string | null): PhoneResponseDto {
    const dto = new PhoneResponseDto();
    dto.phoneMasked = phone ? maskPhone(phone) : null;
    return dto;
  }
}
