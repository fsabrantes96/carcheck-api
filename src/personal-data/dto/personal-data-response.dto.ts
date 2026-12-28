import { ApiProperty } from '@nestjs/swagger';
import { maskCpf } from '../cpf.js';

/**
 * Os dados pessoais da própria conta. O CPF nunca sai inteiro; sem dados
 * salvos, os dois campos são null.
 */
export class PersonalDataResponseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '***.***.***-09',
    description: 'CPF com só os dois últimos dígitos à mostra',
  })
  cpfMasked: string | null;

  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    example: '1990-05-20',
    description: 'Data de nascimento (aaaa-mm-dd)',
  })
  birthDate: string | null;

  static from(
    data: { cpf: string; birthDate: string } | null,
  ): PersonalDataResponseDto {
    const dto = new PersonalDataResponseDto();
    dto.cpfMasked = data ? maskCpf(data.cpf) : null;
    dto.birthDate = data ? data.birthDate : null;
    return dto;
  }
}
