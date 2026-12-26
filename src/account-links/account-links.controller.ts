import {
  Body,
  Controller,
  Header,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import type { JwtPayload } from '../auth/types/jwt-payload.js';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import {
  ApiBodyErrorResponses,
  ApiCommonErrorResponses,
  ApiOperationId,
  throttleDescription,
  TRANSACTION_CONFLICT_DESCRIPTION,
  UNAUTHORIZED_DESCRIPTION,
} from '../common/swagger/api-responses.js';
import { AUTH_THROTTLE } from '../common/throttler/throttler.config.js';
import { AccountLinksService } from './account-links.service.js';
import { ConfirmEmailVerificationDto } from './dto/confirm-email-verification.dto.js';

const NO_CONTENT_HEADERS = {
  'Cache-Control': {
    description: 'no-store: a resposta não deve ser guardada em cache',
    schema: { type: 'string' },
  },
};

/**
 * Rotas dos links da conta. Controller próprio, fora do AuthController, mas
 * sob o mesmo /auth.
 */
@ApiTags('auth')
@ApiCommonErrorResponses()
@Controller('auth/email-verification')
export class AccountLinksController {
  constructor(private readonly links: AccountLinksService) {}

  @Post('request')
  @ApiOperationId('requestEmailVerification')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  @Throttle(AUTH_THROTTLE)
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @ApiNoContentResponse({
    description:
      'Um link novo vai ser enviado ao e-mail da conta, e os anteriores deixam de valer',
    headers: NO_CONTENT_HEADERS,
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `O e-mail já está confirmado (EMAIL_ALREADY_VERIFIED), ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: `${throttleDescription(AUTH_THROTTLE.default.limit)} Há também limites por conta: um link há menos de um minuto (LINK_REQUEST_TOO_SOON) ou links demais em 24 horas (LINK_REQUEST_DAILY_LIMIT)`,
  })
  request(@CurrentUser() user: JwtPayload): Promise<void> {
    return this.links.requestEmailVerification(user.sub);
  }

  // Com login na conta dona do link: quem recebe o e-mail de uma conta criada
  // por outra pessoa não a confirma sem querer.
  @Post('confirm')
  @ApiOperationId('confirmEmailVerification')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  @Throttle(AUTH_THROTTLE)
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @ApiNoContentResponse({
    description:
      'E-mail confirmado (ou a conta já estava confirmada). Não abre sessão',
    headers: NO_CONTENT_HEADERS,
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'Dados inválidos (lista em errors), corpo malformado ou link que não vale mais (LINK_INVALID)',
  })
  @ApiBodyErrorResponses()
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'O link é de outra conta (LINK_FROM_ANOTHER_ACCOUNT)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      '"Conflito ao processar, tente novamente" (conflito de transação no banco; repita a requisição)',
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: throttleDescription(AUTH_THROTTLE.default.limit),
  })
  confirm(
    @Body() dto: ConfirmEmailVerificationDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<void> {
    return this.links.confirmEmailVerification(dto.token, user.sub);
  }
}
