import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, MaxLength } from 'class-validator';
import { EMAIL_MAX_LENGTH } from '../../common/limits.js';

export class RequestPasswordResetDto {
  // A mesma normalização e validação do LoginDto.
  @ApiProperty({ example: 'maria@email.com', maxLength: EMAIL_MAX_LENGTH })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(EMAIL_MAX_LENGTH)
  email: string;
}
