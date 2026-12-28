import { Body, Controller, Get, Header, Post, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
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
  UNAUTHORIZED_DESCRIPTION,
} from '../common/swagger/api-responses.js';
import { AUTH_THROTTLE } from '../common/throttler/throttler.config.js';
import { PersonalDataResponseDto } from './dto/personal-data-response.dto.js';
import { SavePersonalDataDto } from './dto/save-personal-data.dto.js';
import { PersonalDataService } from './personal-data.service.js';

const NO_STORE_HEADERS = {
  'Cache-Control': {
    description: 'no-store: a resposta não deve ser guardada em cache',
    schema: { type: 'string' },
  },
};

/** Dados pessoais da própria conta. Controller próprio, sob o mesmo /auth. */
@ApiTags('auth')
@ApiCommonErrorResponses()
@Controller('auth/personal-data')
export class PersonalDataController {
  constructor(private readonly personalData: PersonalDataService) {}

  @Post()
  @ApiOperationId('savePersonalData')
  @UseGuards(JwtAuthGuard, VerifiedEmailGuard)
  @ApiCookieAuth('session')
  @Throttle(AUTH_THROTTLE)
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({
    type: PersonalDataResponseDto,
    description: 'CPF e data de nascimento salvos. Não há rota para mudar',
    headers: NO_STORE_HEADERS,
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'Dados inválidos (lista em errors), corpo malformado ou menor de 18 anos (UNDERAGE)',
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
    description:
      'A conta já salvou os dados (PERSONAL_DATA_ALREADY_SAVED) ou o CPF já está em outra conta (CPF_ALREADY_REGISTERED)',
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: throttleDescription(AUTH_THROTTLE.default.limit),
  })
  save(
    @Body() dto: SavePersonalDataDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<PersonalDataResponseDto> {
    return this.personalData.save(user.sub, dto);
  }

  @Get()
  @ApiOperationId('getPersonalData')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: PersonalDataResponseDto,
    description:
      'Os dados da própria conta, ou os dois campos null se ela ainda não salvou',
    headers: NO_STORE_HEADERS,
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  get(@CurrentUser() user: JwtPayload): Promise<PersonalDataResponseDto> {
    return this.personalData.get(user.sub);
  }
}
