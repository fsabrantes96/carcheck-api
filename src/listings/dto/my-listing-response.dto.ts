import { ApiProperty } from '@nestjs/swagger';
import { ListingStatus } from '../../generated/prisma/client.js';
import { ListingResponseDto } from './listing-response.dto.js';
import type { ListingWithRelations } from './listing-response.dto.js';

/**
 * Resposta das rotas do dono do anúncio (POST /listings, GET /listings/mine,
 * GET /listings/mine/:id, PATCH, pause, activate e mark-sold): os campos
 * públicos mais o status.
 */
export class MyListingResponseDto extends ListingResponseDto {
  @ApiProperty({ enum: ListingStatus, enumName: 'ListingStatus' })
  status: ListingStatus;

  static override from(
    listing: ListingWithRelations,
    photosBaseUrl: string,
  ): MyListingResponseDto {
    const dto = ListingResponseDto.fillPublicFields(
      new MyListingResponseDto(),
      listing,
      photosBaseUrl,
    );
    dto.status = listing.status;
    return dto;
  }
}
