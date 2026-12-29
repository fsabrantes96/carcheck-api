import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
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
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { LISTING_CANCELLABLE_STATUSES } from '../appointments/appointments.constants.js';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import { parseIdPipe } from '../common/validation/parse-id.pipe.js';
import {
  ACCOUNT_INCOMPLETE_DESCRIPTION,
  ApiBodyErrorResponses,
  ApiCommonErrorResponses,
  ApiOperationId,
  ApiUuidParam,
  EMAIL_NOT_VERIFIED_DESCRIPTION,
  INVALID_UUID_DESCRIPTION,
  TRANSACTION_CONFLICT_DESCRIPTION,
  UNAUTHORIZED_DESCRIPTION,
} from '../common/swagger/api-responses.js';
import { PageQueryDto, PAGINATION_RULE } from '../common/dto/page-query.dto.js';
import { CompleteAccountGuard } from '../auth/complete-account.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { VerifiedEmailGuard } from '../auth/verified-email.guard.js';
import type { JwtPayload } from '../auth/types/jwt-payload.js';
import { CreateListingDto } from './dto/create-listing.dto.js';
import { ListListingsQueryDto } from './dto/list-listings-query.dto.js';
import { ListingResponseDto } from './dto/listing-response.dto.js';
import { MyListingResponseDto } from './dto/my-listing-response.dto.js';
import { PaginatedListingsResponseDto } from './dto/paginated-listings-response.dto.js';
import { PaginatedMyListingsResponseDto } from './dto/paginated-my-listings-response.dto.js';
import { UpdateListingDto } from './dto/update-listing.dto.js';
import { ListingsService } from './listings.service.js';

const NOT_OWNER = 'Este anúncio não pertence a você';
const NOT_FOUND = 'Anúncio não encontrado';
const CANCELS_OPEN_APPOINTMENTS = `Os agendamentos em aberto do anúncio (${LISTING_CANCELLABLE_STATUSES.join(', ')}) são cancelados (CANCELLED, endedBy SELLER).`;
const NO_STORE_HEADER = {
  description: 'no-store: a resposta não deve ser guardada em cache',
  schema: { type: 'string' },
};

@ApiTags('listings')
@ApiCommonErrorResponses()
@Controller('listings')
export class ListingsController {
  constructor(private readonly listings: ListingsService) {}

  @Get()
  @ApiOperationId('listListings')
  @ApiOkResponse({ type: PaginatedListingsResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `Filtros inválidos (lista em errors): UF fora das 27, ${PAGINATION_RULE}, faixas de preço e ano`,
  })
  findAll(
    @Query() query: ListListingsQueryDto,
  ): Promise<PaginatedListingsResponseDto> {
    return this.listings.findAll(query);
  }

  @Get('mine')
  @ApiOperationId('listMyListings')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  // Anúncios do dono, com o status: não ficam em cache.
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: PaginatedMyListingsResponseDto,
    description: 'Anúncios do usuário, sem os arquivados, paginados',
    headers: { 'Cache-Control': NO_STORE_HEADER },
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `Paginação inválida (${PAGINATION_RULE})`,
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  findMine(
    @CurrentUser() user: JwtPayload,
    @Query() query: PageQueryDto,
  ): Promise<PaginatedMyListingsResponseDto> {
    return this.listings.findMine(user.sub, query);
  }

  @Get('mine/:id')
  @ApiOperationId('getMyListing')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  @ApiUuidParam()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    type: MyListingResponseDto,
    headers: { 'Cache-Control': NO_STORE_HEADER },
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: `${NOT_FOUND} (também quando é de outro usuário ou está arquivado)`,
  })
  findOneMine(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<MyListingResponseDto> {
    return this.listings.findOneMine(id, user.sub);
  }

  @Get(':id')
  @ApiOperationId('getListing')
  @ApiUuidParam()
  @ApiOkResponse({ type: ListingResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: NOT_FOUND })
  findOne(@Param('id', parseIdPipe) id: string): Promise<ListingResponseDto> {
    return this.listings.findOnePublic(id);
  }

  @Post()
  @ApiOperationId('createListing')
  @UseGuards(JwtAuthGuard, VerifiedEmailGuard, CompleteAccountGuard)
  @ApiCookieAuth('session')
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: `${EMAIL_NOT_VERIFIED_DESCRIPTION}, ou ${ACCOUNT_INCOMPLETE_DESCRIPTION}`,
  })
  @ApiCreatedResponse({ type: MyListingResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Dados inválidos (lista em errors) ou corpo malformado',
  })
  @ApiBodyErrorResponses()
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateListingDto,
  ): Promise<MyListingResponseDto> {
    return this.listings.create(user.sub, dto);
  }

  @Patch(':id')
  @ApiOperationId('updateListing')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  @ApiUuidParam()
  @ApiOkResponse({ type: MyListingResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `${INVALID_UUID_DESCRIPTION}, ou dados inválidos (inclusive enviar status, que muda só pelas rotas de transição)`,
  })
  @ApiBodyErrorResponses()
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: NOT_OWNER })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: NOT_FOUND })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Anúncio arquivado não pode ser alterado',
  })
  update(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateListingDto,
  ): Promise<MyListingResponseDto> {
    return this.listings.update(id, user.sub, dto);
  }

  @Post(':id/pause')
  @ApiOperationId('pauseListing')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  @ApiUuidParam()
  @ApiOkResponse({
    type: MyListingResponseDto,
    description: `Anúncio pausado (ACTIVE → PAUSED). ${CANCELS_OPEN_APPOINTMENTS}`,
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: NOT_OWNER })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: NOT_FOUND })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `Ação não permitida no status atual do anúncio, ou o status mudou durante a requisição, ou há avaliação paga em andamento (agendamento PAID), ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  pause(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<MyListingResponseDto> {
    return this.listings.pause(id, user.sub);
  }

  @Post(':id/activate')
  @ApiOperationId('activateListing')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  @ApiUuidParam()
  @ApiOkResponse({
    type: MyListingResponseDto,
    description: 'Anúncio reativado (PAUSED → ACTIVE)',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: NOT_OWNER })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: NOT_FOUND })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `Ação não permitida no status atual do anúncio, ou o status mudou durante a requisição, ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  activate(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<MyListingResponseDto> {
    return this.listings.activate(id, user.sub);
  }

  @Post(':id/mark-sold')
  @ApiOperationId('markListingSold')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  @ApiUuidParam()
  @ApiOkResponse({
    type: MyListingResponseDto,
    description: `Anúncio marcado como vendido (ACTIVE ou PAUSED → SOLD). ${CANCELS_OPEN_APPOINTMENTS}`,
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: NOT_OWNER })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: NOT_FOUND })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `Ação não permitida no status atual do anúncio, ou o status mudou durante a requisição, ou há avaliação paga em andamento (agendamento PAID), ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  markSold(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<MyListingResponseDto> {
    return this.listings.markSold(id, user.sub);
  }

  @Delete(':id')
  @ApiOperationId('archiveListing')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  @ApiUuidParam()
  @ApiNoContentResponse({
    description: `Anúncio arquivado (status ARCHIVED); não é apagado do banco. ${CANCELS_OPEN_APPOINTMENTS}`,
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: NOT_OWNER })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: NOT_FOUND })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `Anúncio já arquivado, ou o status mudou durante a requisição, ou há avaliação paga em andamento (agendamento PAID), ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  remove(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<void> {
    return this.listings.remove(id, user.sub);
  }
}
