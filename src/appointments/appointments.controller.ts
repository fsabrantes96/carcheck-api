import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CompleteAccountGuard } from '../auth/complete-account.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { VerifiedEmailGuard } from '../auth/verified-email.guard.js';
import type { JwtPayload } from '../auth/types/jwt-payload.js';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import {
  ApiBodyErrorResponses,
  ACCOUNT_INCOMPLETE_DESCRIPTION,
  ApiCommonErrorResponses,
  ApiOperationId,
  ApiUuidParam,
  EMAIL_NOT_VERIFIED_DESCRIPTION,
  INVALID_UUID_DESCRIPTION,
  throttleDescription,
  TRANSACTION_CONFLICT_DESCRIPTION,
  UNAUTHORIZED_DESCRIPTION,
} from '../common/swagger/api-responses.js';
import {
  APPOINTMENTS_PERIOD_YEAR_MAX,
  APPOINTMENTS_PERIOD_YEAR_MIN,
} from '../common/limits.js';
import { APPOINTMENT_CREATE_THROTTLE } from '../common/throttler/throttler.config.js';
import { parseIdPipe } from '../common/validation/parse-id.pipe.js';
import {
  APPOINTMENT_DAILY_MAX,
  APPOINTMENT_DAILY_WINDOW_HOURS,
} from './appointments.constants.js';
import { AppointmentsService } from './appointments.service.js';
import {
  APPOINTMENT_RESPONSE_MODELS,
  appointmentResponseRef,
  BuyerAppointmentResponseDto,
  InspectorAppointmentResponseDto,
  SellerAppointmentResponseDto,
} from './dto/appointment-response.dto.js';
import type { AppointmentResponseDto } from './dto/appointment-response.dto.js';
import { ListAppointmentsQueryDto } from './dto/list-appointments-query.dto.js';
import { PaginatedAppointmentsResponseDto } from './dto/paginated-appointments-response.dto.js';
import { CreateAppointmentDto } from './dto/create-appointment.dto.js';
import { InspectionReportResponseDto } from './dto/inspection-report-response.dto.js';
import { SubmitInspectionReportDto } from './dto/submit-inspection-report.dto.js';

/**
 * Os GET podem trazer dados reservados aos participantes (endereço completo,
 * laudo): não ficam em cache.
 */
const NO_STORE_HEADERS = {
  'Cache-Control': {
    description: 'no-store: a resposta não deve ser guardada em cache',
    schema: { type: 'string' as const },
  },
};

/**
 * Agendamento é recurso privado: só os participantes sabem que ele existe
 * (404 para os demais). Sem RolesGuard: vale o papel do usuário NAQUELE
 * agendamento, não a role global.
 */
@ApiTags('appointments')
@ApiExtraModels(...APPOINTMENT_RESPONSE_MODELS)
@ApiCommonErrorResponses()
@ApiCookieAuth('session')
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: UNAUTHORIZED_DESCRIPTION,
})
@UseGuards(JwtAuthGuard)
@Controller('appointments')
export class AppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Post()
  @ApiOperationId('createAppointment')
  @UseGuards(VerifiedEmailGuard, CompleteAccountGuard)
  @Throttle(APPOINTMENT_CREATE_THROTTLE)
  @ApiCreatedResponse({
    type: BuyerAppointmentResponseDto,
    description:
      'Pedido criado (AWAITING_SELLER: aguarda a aprovação do vendedor); quem pede vira o comprador',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'Dados inválidos (inclusive campos não permitidos como status, preço, comprador ou vendedor), antecedência mínima ou horizonte de 60 dias, ou corpo malformado',
  })
  @ApiBodyErrorResponses()
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: `${EMAIL_NOT_VERIFIED_DESCRIPTION}, ou ${ACCOUNT_INCOMPLETE_DESCRIPTION}, ou agendar no próprio anúncio, ou consigo mesmo como avaliador`,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description:
      'Anúncio não encontrado (ou não ACTIVE), ou avaliador não encontrado (ou não verificado)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `Avaliador indisponível para o anúncio, preço abaixo do mínimo, avaliador sem endereço cadastrado, horário ocupado ou pedido em andamento duplicado, ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: `${throttleDescription(APPOINTMENT_CREATE_THROTTLE.default.limit)} Há também um limite por conta: ${APPOINTMENT_DAILY_MAX} pedidos em ${APPOINTMENT_DAILY_WINDOW_HOURS} horas, em qualquer estado (APPOINTMENT_DAILY_LIMIT).`,
  })
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateAppointmentDto,
  ): Promise<BuyerAppointmentResponseDto> {
    return this.appointments.create(user.sub, dto);
  }

  // Rotas estáticas antes de ':id'.
  @Get()
  @ApiOperationId('listAppointments')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: PaginatedAppointmentsResponseDto,
    headers: NO_STORE_HEADERS,
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `Filtros inválidos (lista em errors): as, status, page, limit <= 50, sort, startsFrom e startsBefore (data e hora com fuso, ano de ${APPOINTMENTS_PERIOD_YEAR_MIN} a ${APPOINTMENTS_PERIOD_YEAR_MAX}) ou startsFrom que não é anterior a startsBefore`,
  })
  list(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListAppointmentsQueryDto,
  ): Promise<PaginatedAppointmentsResponseDto> {
    return this.appointments.list(user.sub, query);
  }

  @Get(':id')
  @ApiOperationId('getAppointment')
  @ApiUuidParam()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    schema: appointmentResponseRef(),
    description: 'Formato conforme o seu papel (myRole)',
    headers: NO_STORE_HEADERS,
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Agendamento não encontrado (ou você não participa dele)',
  })
  findOne(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<AppointmentResponseDto> {
    return this.appointments.findOne(id, user.sub);
  }

  @Post(':id/seller-accept')
  @ApiOperationId('acceptAppointmentAsSeller')
  @ApiUuidParam()
  @HttpCode(200)
  @ApiOkResponse({
    type: SellerAppointmentResponseDto,
    description:
      'Aprovado pelo vendedor (AWAITING_SELLER → REQUESTED): o pedido segue para o avaliador, com prazo próprio contado da aprovação',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'Você não pode aprovar este agendamento (só o vendedor)',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Agendamento não encontrado (ou você não participa dele)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `Estado não permite (só em AWAITING_SELLER), prazo expirado ou estado mudou, ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  acceptAsSeller(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<SellerAppointmentResponseDto> {
    return this.appointments.acceptAsSeller(id, user.sub);
  }

  @Post(':id/seller-decline')
  @ApiOperationId('declineAppointmentAsSeller')
  @ApiUuidParam()
  @HttpCode(200)
  @ApiOkResponse({
    type: SellerAppointmentResponseDto,
    description:
      'Recusado pelo vendedor, sem motivo (AWAITING_SELLER → DECLINED, endedBy SELLER)',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'Você não pode recusar este agendamento (só o vendedor)',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Agendamento não encontrado (ou você não participa dele)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `Estado não permite (só em AWAITING_SELLER), prazo expirado ou estado mudou, ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  declineAsSeller(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<SellerAppointmentResponseDto> {
    return this.appointments.declineAsSeller(id, user.sub);
  }

  @Post(':id/accept')
  @ApiOperationId('acceptAppointment')
  @ApiUuidParam()
  @HttpCode(200)
  @ApiOkResponse({
    type: InspectorAppointmentResponseDto,
    description:
      'Aceito (REQUESTED → ACCEPTED): agendamento confirmado, sem prazo; ocupa o horário do avaliador',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'Você não pode aceitar este agendamento (só o avaliador)',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Agendamento não encontrado (ou você não participa dele)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `Estado não permite, prazo expirado, perfil não verificado, estado mudou ou horário não está mais disponível, ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  accept(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<InspectorAppointmentResponseDto> {
    return this.appointments.accept(id, user.sub);
  }

  @Post(':id/decline')
  @ApiOperationId('declineAppointment')
  @ApiUuidParam()
  @HttpCode(200)
  @ApiOkResponse({
    type: InspectorAppointmentResponseDto,
    description:
      'Recusado pelo avaliador (REQUESTED → DECLINED, endedBy INSPECTOR)',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'Você não pode recusar este agendamento (só o avaliador)',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Agendamento não encontrado (ou você não participa dele)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `Estado não permite, prazo expirado ou estado mudou, ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  decline(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<InspectorAppointmentResponseDto> {
    return this.appointments.decline(id, user.sub);
  }

  @Post(':id/cancel')
  @ApiOperationId('cancelAppointment')
  @ApiUuidParam()
  @HttpCode(200)
  @ApiOkResponse({
    schema: appointmentResponseRef(),
    description: 'Cancelado (antes do pagamento); formato conforme o seu papel',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Agendamento não encontrado (ou você não participa dele)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `Estado não permite (ex.: já pago ou encerrado, ou o vendedor em AWAITING_SELLER, que recusa em vez de cancelar), prazo expirado ou estado mudou, ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  cancel(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<AppointmentResponseDto> {
    return this.appointments.cancel(id, user.sub);
  }

  @Post(':id/report')
  @ApiOperationId('submitAppointmentReport')
  @ApiUuidParam()
  @HttpCode(200)
  @ApiOkResponse({
    type: InspectorAppointmentResponseDto,
    description:
      'Laudo enviado (ACCEPTED → COMPLETED); não pode ser alterado depois',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `Dados inválidos (lista em errors), corpo malformado ou ${INVALID_UUID_DESCRIPTION}`,
  })
  @ApiBodyErrorResponses()
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description:
      'Você não pode enviar o laudo deste agendamento (só o avaliador)',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Agendamento não encontrado (ou você não participa dele)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `Estado não permite (só em ACCEPTED), envio antes do início da avaliação ou estado mudou, ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  submitReport(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: SubmitInspectionReportDto,
  ): Promise<InspectorAppointmentResponseDto> {
    return this.appointments.submitReport(id, user.sub, dto);
  }

  @Get(':id/report')
  @ApiOperationId('getAppointmentReport')
  @ApiUuidParam()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: InspectionReportResponseDto,
    description: 'O laudo, igual para os três participantes',
    headers: NO_STORE_HEADERS,
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description:
      'Agendamento não encontrado (ou você não participa dele), ou laudo ainda não enviado',
  })
  getReport(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<InspectionReportResponseDto> {
    return this.appointments.getReport(id, user.sub);
  }
}
