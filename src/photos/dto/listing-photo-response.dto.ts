import { ApiProperty } from '@nestjs/swagger';
import {
  PHOTO_CARD_MAX_WIDTH,
  PHOTO_FULL_MAX_SIDE,
} from '../../common/limits.js';
import { photoUrl, PhotoVariant } from '../photo-variant.js';

/** Foto de um anúncio nas respostas. A primeira da lista é a capa. */
export class ListingPhotoResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ type: 'integer', description: 'Largura da versão full' })
  width: number;
  @ApiProperty({ type: 'integer', description: 'Altura da versão full' })
  height: number;
  @ApiProperty({
    format: 'uri',
    description: `WebP com largura máxima de ${PHOTO_CARD_MAX_WIDTH}`,
  })
  cardUrl: string;
  @ApiProperty({
    format: 'uri',
    description: `WebP com lado maior até ${PHOTO_FULL_MAX_SIDE}`,
  })
  fullUrl: string;

  static from(
    photo: { id: string; width: number; height: number },
    baseUrl: string,
  ): ListingPhotoResponseDto {
    return {
      id: photo.id,
      width: photo.width,
      height: photo.height,
      cardUrl: photoUrl(baseUrl, photo.id, PhotoVariant.CARD),
      fullUrl: photoUrl(baseUrl, photo.id, PhotoVariant.FULL),
    };
  }
}
