import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';
import {
  LINK_TOKEN_MAX_LENGTH,
  LINK_TOKEN_MIN_LENGTH,
  PASSWORD_MAX_BYTES,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../../common/limits.js';
import { MaxBytes } from '../../common/validation/max-bytes.js';

export class ResetPasswordDto {
  @ApiProperty({
    minLength: LINK_TOKEN_MIN_LENGTH,
    maxLength: LINK_TOKEN_MAX_LENGTH,
    description: 'O código que veio no link do e-mail, depois de #codigo=',
  })
  @IsString()
  @MinLength(LINK_TOKEN_MIN_LENGTH)
  @MaxLength(LINK_TOKEN_MAX_LENGTH)
  token: string;

  // As mesmas regras da senha do RegisterDto.
  @ApiProperty({
    minLength: PASSWORD_MIN_LENGTH,
    maxLength: PASSWORD_MAX_LENGTH,
    description: `No máximo ${PASSWORD_MAX_BYTES} bytes em UTF-8 (acentos ocupam 2 bytes; emoji, 4)`,
  })
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(PASSWORD_MAX_LENGTH)
  @MaxBytes(PASSWORD_MAX_BYTES)
  password: string;
}
