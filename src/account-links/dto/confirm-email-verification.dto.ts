import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';
import {
  LINK_TOKEN_MAX_LENGTH,
  LINK_TOKEN_MIN_LENGTH,
} from '../../common/limits.js';

export class ConfirmEmailVerificationDto {
  @ApiProperty({
    minLength: LINK_TOKEN_MIN_LENGTH,
    maxLength: LINK_TOKEN_MAX_LENGTH,
    description: 'O código que veio no link do e-mail, depois de #codigo=',
  })
  @IsString()
  @MinLength(LINK_TOKEN_MIN_LENGTH)
  @MaxLength(LINK_TOKEN_MAX_LENGTH)
  token: string;
}
