import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsUUID } from 'class-validator';
import { PHOTOS_PER_LISTING_MAX } from '../../common/limits.js';
import { UniqueArray } from '../../common/validation/unique-array.js';

/** O Postgres compara o id como texto: caixa alta vira minúscula. */
function toLowerCaseIds({ value }: { value: unknown }): unknown {
  return Array.isArray(value)
    ? value.map((id: unknown) =>
        typeof id === 'string' ? id.toLowerCase() : id,
      )
    : value;
}

export class ReorderListingPhotosDto {
  @ApiProperty({
    type: 'array',
    items: { type: 'string', format: 'uuid' },
    maxItems: PHOTOS_PER_LISTING_MAX,
    uniqueItems: true,
    description:
      'Exatamente as fotos atuais do anúncio, na nova ordem; a primeira é a capa',
  })
  @Transform(toLowerCaseIds)
  @IsArray({ message: 'photoIds precisa ser uma lista' })
  @ArrayMaxSize(PHOTOS_PER_LISTING_MAX, {
    message: `photoIds pode ter no máximo ${PHOTOS_PER_LISTING_MAX} itens`,
  })
  @IsUUID(undefined, {
    each: true,
    message: 'cada item de photoIds precisa ser um uuid',
  })
  @UniqueArray({ message: 'photoIds não pode repetir ids' })
  photoIds: string[];
}
