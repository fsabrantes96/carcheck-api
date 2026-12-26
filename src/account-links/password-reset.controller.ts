import { Body, Controller, Post } from '@nestjs/common';
import { RequestPasswordResetDto } from './dto/request-password-reset.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { PasswordResetService } from './password-reset.service.js';

@Controller('auth/password-reset')
export class PasswordResetController {
  constructor(private readonly passwords: PasswordResetService) {}

  @Post('request')
  request(@Body() dto: RequestPasswordResetDto): Promise<void> {
    return this.passwords.request(dto.email);
  }

  @Post('confirm')
  confirm(@Body() dto: ResetPasswordDto): Promise<void> {
    return this.passwords.reset(dto.token, dto.password);
  }
}
