import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import { PAGINATION_RULE } from '../common/dto/page-query.dto.js';
import { CITY_MAX_LENGTH } from '../common/limits.js';
import {
  ApiBodyErrorResponses,
  ACCOUNT_INCOMPLETE_DESCRIPTION,
  ApiCommonErrorResponses,
  ApiOperationId,
  ApiUuidParam,
  EMAIL_NOT_VERIFIED_DESCRIPTION,
  INVALID_UUID_DESCRIPTION,
  TRANSACTION_CONFLICT_DESCRIPTION,
  UNAUTHORIZED_DESCRIPTION,
} from '../common/swagger/api-responses.js';
import { parseIdPipe } from '../common/validation/parse-id.pipe.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { CompleteAccountGuard } from '../auth/complete-account.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { VerifiedEmailGuard } from '../auth/verified-email.guard.js';
import type { JwtPayload } from '../auth/types/jwt-payload.js';
import { AvailableSlotsResponseDto } from './dto/available-slots-response.dto.js';
import { CreateInspectorProfileDto } from './dto/create-inspector-profile.dto.js';
import {
  AVAILABLE_SLOTS_QUERY_RULE,
  ListAvailableSlotsQueryDto,
} from './dto/list-available-slots-query.dto.js';
import { InspectorAvailabilityService } from './inspector-availability.service.js';
import { InspectorResponseDto } from './dto/inspector-response.dto.js';
import { ListInspectorsQueryDto } from './dto/list-inspectors-query.dto.js';
import { MyInspectorProfileResponseDto } from './dto/my-inspector-profile-response.dto.js';
import { PaginatedInspectorsResponseDto } from './dto/paginated-inspectors-response.dto.js';
import { UpdateInspectorProfileDto } from './dto/update-inspector-profile.dto.js';
import {
  InspectorsService,
  PLACE_FIELDS_TOGETHER,
} from './inspectors.service.js';

/** Mensagem do RolesGuard quando o usuário não tem a role INSPECTOR. */
const NOT_INSPECTOR_DESCRIPTION =
  '"Sem permissão para esta ação": o usuário não tem a role INSPECTOR';

@ApiTags('inspectors')
@ApiCommonErrorResponses()
@Controller('inspectors')
export class InspectorsController {
  constructor(
    private readonly inspectors: InspectorsService,
    private readonly availability: InspectorAvailabilityService,
  ) {}

  @Get()
  @ApiOperationId('listInspectors')
  @ApiOkResponse({
    type: PaginatedInspectorsResponseDto,
    description:
      'Avaliadores que podem receber pedido (verificados, com endereço e com preço base a partir de MIN_INSPECTION_PRICE_CENTS), paginados',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `Paginação inválida (${PAGINATION_RULE}), city com mais de ${CITY_MAX_LENGTH} caracteres, state fora das 27 UFs ou sort fora de InspectorSort`,
  })
  findAll(
    @Query() query: ListInspectorsQueryDto,
  ): Promise<PaginatedInspectorsResponseDto> {
    return this.inspectors.findAllVerified(query);
  }

  @Post('me')
  @ApiOperationId('createMyInspectorProfile')
  @UseGuards(JwtAuthGuard, VerifiedEmailGuard, CompleteAccountGuard)
  @ApiCookieAuth('session')
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: `${EMAIL_NOT_VERIFIED_DESCRIPTION}, ou ${ACCOUNT_INCOMPLETE_DESCRIPTION}`,
  })
  @ApiCreatedResponse({ type: InspectorResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'Dados inválidos ou preço base abaixo de MIN_INSPECTION_PRICE_CENTS',
  })
  @ApiBodyErrorResponses()
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `"Você já possui perfil de avaliador", ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateInspectorProfileDto,
  ): Promise<InspectorResponseDto> {
    return this.inspectors.create(user.sub, dto);
  }

  @Get('me')
  @ApiOperationId('getMyInspectorProfile')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSPECTOR')
  @ApiCookieAuth('session')
  // Endereço completo: não fica em cache.
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: MyInspectorProfileResponseDto,
    description:
      'Perfil do avaliador com o endereço completo, a comissão atual e o repasse estimado',
    headers: {
      'Cache-Control': {
        description: 'no-store: a resposta não deve ser guardada em cache',
        schema: { type: 'string' },
      },
    },
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: NOT_INSPECTOR_DESCRIPTION,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Perfil de avaliador não encontrado',
  })
  findMine(
    @CurrentUser() user: JwtPayload,
  ): Promise<MyInspectorProfileResponseDto> {
    return this.inspectors.findMine(user.sub);
  }

  @Patch('me')
  @ApiOperationId('updateMyInspectorProfile')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('INSPECTOR')
  @ApiCookieAuth('session')
  @ApiOkResponse({ type: InspectorResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `Dados inválidos ("${PLACE_FIELDS_TOGETHER}" quando só parte deles vem no corpo) ou basePriceCents (quando enviado) abaixo de MIN_INSPECTION_PRICE_CENTS`,
  })
  @ApiBodyErrorResponses()
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: NOT_INSPECTOR_DESCRIPTION,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Perfil de avaliador não encontrado',
  })
  update(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateInspectorProfileDto,
  ): Promise<InspectorResponseDto> {
    return this.inspectors.update(user.sub, dto);
  }

  // Exige login e não fica em cache: os horários livres revelam, por
  // exclusão, os ocupados.
  @Get(':id/available-slots')
  @ApiOperationId('listInspectorAvailableSlots')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  @ApiUuidParam()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: AvailableSlotsResponseDto,
    description:
      'Horários livres do avaliador, só os livres e em ordem, na grade de Brasília (segunda a sábado, das 8h às 18h), com a antecedência mínima e o horizonte de 60 dias do pedido. "Livre" vale para o horário e o avaliador: o POST /appointments ainda confere o comprador, o anúncio e o pedido duplicado, e pode recusar um horário desta lista',
    headers: {
      'Cache-Control': {
        description: 'no-store: a resposta não deve ser guardada em cache',
        schema: { type: 'string' },
      },
    },
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `${INVALID_UUID_DESCRIPTION}; parâmetros inválidos (${AVAILABLE_SLOTS_QUERY_RULE}); INVALID_SCHEDULE quando from está além do horizonte de 60 dias`,
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Avaliador não encontrado (ou ainda não verificado)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      'Avaliador com preço abaixo do mínimo (INSPECTOR_UNAVAILABLE) ou sem endereço cadastrado (INSPECTOR_ADDRESS_MISSING), os mesmos erros do POST /appointments',
  })
  listAvailableSlots(
    @Param('id', parseIdPipe) id: string,
    @Query() query: ListAvailableSlotsQueryDto,
  ): Promise<AvailableSlotsResponseDto> {
    return this.availability.listAvailableSlots(id, query);
  }

  // Fica no fim, depois das rotas `me`: as rotas são registradas na ordem da
  // declaração, e antes delas o `:id` capturaria o GET /inspectors/me.
  @Get(':id')
  @ApiOperationId('getInspector')
  @ApiUuidParam()
  @ApiOkResponse({ type: InspectorResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Avaliador não encontrado (ou ainda não verificado)',
  })
  findOne(@Param('id', parseIdPipe) id: string): Promise<InspectorResponseDto> {
    return this.inspectors.findOne(id);
  }
}
