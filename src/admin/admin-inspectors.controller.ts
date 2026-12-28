import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import type { JwtPayload } from '../auth/types/jwt-payload.js';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import { PAGINATION_RULE } from '../common/dto/page-query.dto.js';
import {
  ApiCommonErrorResponses,
  ApiOperationId,
  ApiUuidParam,
  INVALID_UUID_DESCRIPTION,
  TRANSACTION_CONFLICT_DESCRIPTION,
  UNAUTHORIZED_DESCRIPTION,
} from '../common/swagger/api-responses.js';
import { parseIdPipe } from '../common/validation/parse-id.pipe.js';
import { AdminInspectorsService } from './admin-inspectors.service.js';
import { AdminInspectorResponseDto } from './dto/admin-inspector-response.dto.js';
import { ListAdminInspectorsQueryDto } from './dto/list-admin-inspectors-query.dto.js';
import { PaginatedAdminInspectorsResponseDto } from './dto/paginated-admin-inspectors-response.dto.js';

const NO_STORE_HEADERS = {
  'Cache-Control': {
    description: 'no-store: a resposta não deve ser guardada em cache',
    schema: { type: 'string' },
  },
};

const NOT_FOUND_DESCRIPTION = 'Avaliador não encontrado';

/** Só para administradores. A role ADMIN é dada direto no banco. */
@ApiTags('admin')
@ApiCommonErrorResponses()
@ApiCookieAuth('session')
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: UNAUTHORIZED_DESCRIPTION,
})
@ApiForbiddenResponse({
  type: ErrorResponseDto,
  description: '"Sem permissão para esta ação": o usuário não tem a role ADMIN',
})
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@Controller('admin/inspectors')
export class AdminInspectorsController {
  constructor(private readonly inspectors: AdminInspectorsService) {}

  @Get()
  @ApiOperationId('listInspectorsForAdmin')
  // E-mail e endereço dos avaliadores: não fica em cache.
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: PaginatedAdminInspectorsResponseDto,
    description: 'Perfis com o status pedido, paginados',
    headers: NO_STORE_HEADERS,
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `status ausente ou fora de AdminInspectorStatus, ou paginação inválida (${PAGINATION_RULE})`,
  })
  list(
    @Query() query: ListAdminInspectorsQueryDto,
  ): Promise<PaginatedAdminInspectorsResponseDto> {
    return this.inspectors.list(query);
  }

  @Post(':id/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperationId('verifyInspector')
  @ApiUuidParam()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: AdminInspectorResponseDto,
    description: 'O perfil verificado; o avaliador é avisado por e-mail',
    headers: NO_STORE_HEADERS,
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: NOT_FOUND_DESCRIPTION,
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `"Este avaliador já está verificado" (INVALID_STATE), ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  verify(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<AdminInspectorResponseDto> {
    return this.inspectors.verify(id, user.sub);
  }

  @Post(':id/unverify')
  @HttpCode(HttpStatus.OK)
  @ApiOperationId('unverifyInspector')
  @ApiUuidParam()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: AdminInspectorResponseDto,
    description:
      'O perfil sem verificação; os agendamentos já aceitos continuam',
    headers: NO_STORE_HEADERS,
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: NOT_FOUND_DESCRIPTION,
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `"Este avaliador não está verificado" (INVALID_STATE), ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  unverify(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<AdminInspectorResponseDto> {
    return this.inspectors.unverify(id, user.sub);
  }
}
