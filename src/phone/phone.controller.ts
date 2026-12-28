import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import type { JwtPayload } from '../auth/types/jwt-payload.js';
import { VerifiedEmailGuard } from '../auth/verified-email.guard.js';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import {
  ApiBodyErrorResponses,
  ApiCommonErrorResponses,
  ApiOperationId,
  EMAIL_NOT_VERIFIED_DESCRIPTION,
  throttleDescription,
  TRANSACTION_CONFLICT_DESCRIPTION,
  UNAUTHORIZED_DESCRIPTION,
} from '../common/swagger/api-responses.js';
import { AUTH_THROTTLE } from '../common/throttler/throttler.config.js';
import { ConfirmPhoneDto } from './dto/confirm-phone.dto.js';
import { PhoneResponseDto } from './dto/phone-response.dto.js';
import { RequestPhoneCodeDto } from './dto/request-phone-code.dto.js';
import {
  PHONE_CODE_DAILY_MAX,
  PHONE_CODE_MAX_ATTEMPTS,
  PHONE_CODE_TTL_MINUTES,
} from './phone.constants.js';
import { PhoneService } from './phone.service.js';

const NO_STORE_HEADERS = {
  'Cache-Control': {
    description: 'no-store: a resposta não deve ser guardada em cache',
    schema: { type: 'string' },
  },
};

/** Celular da própria conta. Controller próprio, sob o mesmo /auth. */
@ApiTags('auth')
@ApiCommonErrorResponses()
@Controller('auth/phone')
export class PhoneController {
  constructor(private readonly phones: PhoneService) {}

  @Post('request')
  @ApiOperationId('requestPhoneCode')
  @UseGuards(JwtAuthGuard, VerifiedEmailGuard)
  @ApiCookieAuth('session')
  @Throttle(AUTH_THROTTLE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  @ApiNoContentResponse({
    description: `Código enviado por SMS, válido por ${PHONE_CODE_TTL_MINUTES} minutos. Os códigos anteriores deixam de valer`,
    headers: NO_STORE_HEADERS,
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Celular inválido (lista em errors) ou corpo malformado',
  })
  @ApiBodyErrorResponses()
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: EMAIL_NOT_VERIFIED_DESCRIPTION,
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `O celular já é o confirmado desta conta (PHONE_ALREADY_CONFIRMED) ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: `${throttleDescription(AUTH_THROTTLE.default.limit)} Há também um código por minuto por conta (PHONE_CODE_TOO_SOON) e ${PHONE_CODE_DAILY_MAX} códigos em 24 horas, da conta ou para o mesmo celular (PHONE_CODE_DAILY_LIMIT)`,
  })
  @ApiServiceUnavailableResponse({
    type: ErrorResponseDto,
    description:
      'O SMS não saiu (SMS_SEND_FAILED): não há provedor de SMS ou o envio falhou. Um pedido que falhou no envio conta nos limites',
  })
  request(
    @Body() dto: RequestPhoneCodeDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<void> {
    return this.phones.requestCode(user.sub, dto.phone);
  }

  @Post('confirm')
  @ApiOperationId('confirmPhone')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  @Throttle(AUTH_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: PhoneResponseDto,
    description:
      'Celular confirmado. Se a conta já tinha um, o novo o substitui',
    headers: NO_STORE_HEADERS,
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `Código inválido (lista em errors), corpo malformado, código errado (PHONE_CODE_INVALID) ou código que não vale mais (PHONE_CODE_EXPIRED): vencido, usado, trocado por outro ou com ${PHONE_CODE_MAX_ATTEMPTS} erros`,
  })
  @ApiBodyErrorResponses()
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `O celular já está confirmado em outra conta (PHONE_ALREADY_REGISTERED) ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: throttleDescription(AUTH_THROTTLE.default.limit),
  })
  confirm(
    @Body() dto: ConfirmPhoneDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<PhoneResponseDto> {
    return this.phones.confirm(user.sub, dto.code);
  }

  @Get()
  @ApiOperationId('getPhone')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: PhoneResponseDto,
    description: 'O celular confirmado da própria conta',
    headers: NO_STORE_HEADERS,
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  get(@CurrentUser() user: JwtPayload): Promise<PhoneResponseDto> {
    return this.phones.get(user.sub);
  }
}
