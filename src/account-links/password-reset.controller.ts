import { Body, Controller, Header, HttpCode, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import {
  ApiBodyErrorResponses,
  ApiCommonErrorResponses,
  ApiOperationId,
  throttleDescription,
} from '../common/swagger/api-responses.js';
import { AUTH_THROTTLE } from '../common/throttler/throttler.config.js';
import { RequestPasswordResetDto } from './dto/request-password-reset.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { PasswordResetService } from './password-reset.service.js';

const NO_CONTENT_HEADERS = {
  'Cache-Control': {
    description: 'no-store: a resposta não deve ser guardada em cache',
    schema: { type: 'string' },
  },
};

const CONFLICT_DESCRIPTION =
  '"Conflito ao processar, tente novamente" (conflito de transação no banco; repita a requisição)';

/** A senha esquecida. Rotas públicas: quem precisa delas não consegue entrar. */
@ApiTags('auth')
@ApiCommonErrorResponses()
@Controller('auth/password-reset')
export class PasswordResetController {
  constructor(private readonly passwords: PasswordResetService) {}

  @Post('request')
  @ApiOperationId('requestPasswordReset')
  @Throttle(AUTH_THROTTLE)
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @ApiNoContentResponse({
    description:
      'Pedido recebido. Responde igual quando o e-mail não tem conta ou a conta já pediu links demais',
    headers: NO_CONTENT_HEADERS,
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Dados inválidos (lista em errors) ou corpo malformado',
  })
  @ApiBodyErrorResponses()
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: CONFLICT_DESCRIPTION,
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: throttleDescription(AUTH_THROTTLE.default.limit),
  })
  request(@Body() dto: RequestPasswordResetDto): Promise<void> {
    return this.passwords.request(dto.email);
  }

  @Post('confirm')
  @ApiOperationId('resetPassword')
  @Throttle(AUTH_THROTTLE)
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @ApiNoContentResponse({
    description:
      'Senha trocada, e todos os logins abertos da conta deixam de valer. Não abre sessão',
    headers: NO_CONTENT_HEADERS,
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'Dados inválidos (lista em errors), corpo malformado ou link que não vale mais (LINK_INVALID)',
  })
  @ApiBodyErrorResponses()
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: CONFLICT_DESCRIPTION,
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: throttleDescription(AUTH_THROTTLE.default.limit),
  })
  confirm(@Body() dto: ResetPasswordDto): Promise<void> {
    return this.passwords.reset(dto.token, dto.password);
  }
}
