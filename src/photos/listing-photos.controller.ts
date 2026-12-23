import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  Post,
  Put,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import type { JwtPayload } from '../auth/types/jwt-payload.js';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import { PHOTO_MISSING_MESSAGE } from '../common/http/http-error-messages.js';
import { PHOTOS_PER_LISTING_MAX } from '../common/limits.js';
import {
  ApiBodyErrorResponses,
  ApiCommonErrorResponses,
  ApiOperationId,
  ApiPhotoUploadErrorResponses,
  ApiUuidParam,
  INVALID_UUID_DESCRIPTION,
  throttleDescription,
  TRANSACTION_CONFLICT_DESCRIPTION,
  UNAUTHORIZED_DESCRIPTION,
} from '../common/swagger/api-responses.js';
import { PHOTO_UPLOAD_THROTTLE } from '../common/throttler/throttler.config.js';
import { parseIdPipe } from '../common/validation/parse-id.pipe.js';
import { MyListingResponseDto } from '../listings/dto/my-listing-response.dto.js';
import { ReorderListingPhotosDto } from './dto/reorder-listing-photos.dto.js';
import { ListingPhotosService } from './listing-photos.service.js';
import {
  PHOTO_FIELD,
  PhotoUploadInterceptor,
} from './photo-upload.interceptor.js';
import type { UploadedPhoto } from './photo-upload.interceptor.js';

const NOT_OWNER = 'Este anúncio não pertence a você';
const NOT_FOUND = 'Anúncio não encontrado';
const ARCHIVED = 'Anúncio arquivado não pode ser alterado';

@ApiTags('listings')
@ApiCommonErrorResponses()
@Controller('listings')
export class ListingPhotosController {
  constructor(private readonly photos: ListingPhotosService) {}

  @Post(':id/photos')
  @ApiOperationId('uploadListingPhoto')
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(PhotoUploadInterceptor)
  @Throttle(PHOTO_UPLOAD_THROTTLE)
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: throttleDescription(PHOTO_UPLOAD_THROTTLE.default.limit),
  })
  @ApiCookieAuth('session')
  @ApiUuidParam()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: [PHOTO_FIELD],
      properties: {
        [PHOTO_FIELD]: {
          type: 'string',
          format: 'binary',
          description:
            'Uma imagem JPEG, PNG ou WebP, sem outros campos no corpo',
        },
      },
    },
  })
  @ApiCreatedResponse({
    type: MyListingResponseDto,
    description: 'Foto gravada no fim da lista do anúncio',
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `${INVALID_UUID_DESCRIPTION}, arquivo ausente ou campo errado (lista em errors), multipart malformado (INVALID_BODY) ou imagem recusada (INVALID_PHOTO)`,
  })
  @ApiPhotoUploadErrorResponses()
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: NOT_OWNER })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: NOT_FOUND })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `${ARCHIVED}, ou o anúncio já tem o máximo de fotos (PHOTO_LIMIT_REACHED), ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  upload(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @UploadedFile() file: UploadedPhoto | undefined,
  ): Promise<MyListingResponseDto> {
    if (!file) throw new BadRequestException([PHOTO_MISSING_MESSAGE]);
    return this.photos.upload(id, user.sub, file.buffer);
  }

  @Put(':id/photos/order')
  @ApiOperationId('reorderListingPhotos')
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  @ApiUuidParam()
  @ApiOkResponse({ type: MyListingResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `${INVALID_UUID_DESCRIPTION}, dados inválidos (lista em errors): lista ausente, mais de ${PHOTOS_PER_LISTING_MAX} ids, id repetido ou que não é uuid; ou corpo malformado (INVALID_BODY)`,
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
    description: `${ARCHIVED}, ou as fotos mudaram (STATE_CHANGED), ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  reorder(
    @Param('id', parseIdPipe) id: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto: ReorderListingPhotosDto,
  ): Promise<MyListingResponseDto> {
    return this.photos.reorder(id, user.sub, dto.photoIds);
  }

  @Delete(':id/photos/:photoId')
  @ApiOperationId('deleteListingPhoto')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  @ApiCookieAuth('session')
  @ApiUuidParam()
  @ApiParam({ name: 'photoId', type: String, format: 'uuid' })
  @ApiNoContentResponse({ description: 'Foto apagada' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: INVALID_UUID_DESCRIPTION,
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: UNAUTHORIZED_DESCRIPTION,
  })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: NOT_OWNER })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: `${NOT_FOUND}, ou a foto não é deste anúncio (PHOTO_NOT_FOUND)`,
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: `${ARCHIVED}, ${TRANSACTION_CONFLICT_DESCRIPTION}`,
  })
  remove(
    @Param('id', parseIdPipe) id: string,
    @Param('photoId', parseIdPipe) photoId: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<void> {
    return this.photos.remove(id, user.sub, photoId);
  }
}
