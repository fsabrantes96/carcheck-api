import { Controller, Get, Param, Res, StreamableFile } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { ErrorResponseDto } from '../common/dto/error-response.dto.js';
import {
  ApiCommonErrorResponses,
  ApiOperationId,
  INVALID_UUID_DESCRIPTION,
  throttleDescription,
} from '../common/swagger/api-responses.js';
import { PHOTO_READ_THROTTLE } from '../common/throttler/throttler.config.js';
import { parseIdPipe } from '../common/validation/parse-id.pipe.js';
import { ListingPhotosService } from './listing-photos.service.js';
import { parsePhotoVariantPipe } from './parse-photo-variant.pipe.js';
import { PhotoVariant } from './photo-variant.js';

@ApiTags('photos')
@ApiCommonErrorResponses()
@Controller('photos')
export class PhotosController {
  constructor(private readonly photos: ListingPhotosService) {}

  @Get(':photoId/:variant')
  @ApiOperationId('getPhoto')
  @Throttle(PHOTO_READ_THROTTLE)
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: throttleDescription(PHOTO_READ_THROTTLE.default.limit),
  })
  @ApiParam({ name: 'photoId', type: String, format: 'uuid' })
  @ApiParam({
    name: 'variant',
    enum: PhotoVariant,
    enumName: 'PhotoVariant',
  })
  @ApiOkResponse({
    description:
      'A imagem. Pública: quem tem o endereço vê, em qualquer status do anúncio',
    content: { 'image/webp': { schema: { type: 'string', format: 'binary' } } },
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: `${INVALID_UUID_DESCRIPTION}, ou variante inválida (lista em errors)`,
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Foto não encontrada',
  })
  async get(
    @Param('photoId', parseIdPipe) photoId: string,
    @Param('variant', parsePhotoVariantPipe) variant: PhotoVariant,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const data = await this.photos.read(photoId, variant);
    // Só depois de achar a foto: o 404 mantém o no-store e o CORP do helmet.
    res.set({
      'Cache-Control': 'public, max-age=3600',
      // O front é de outra origem e usa a URL direto no <img> (risco 58).
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    return new StreamableFile(data, {
      type: 'image/webp',
      length: data.length,
    });
  }
}
