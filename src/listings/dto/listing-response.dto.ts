import { ApiProperty } from '@nestjs/swagger';
import {
  FuelType,
  ListingStatus,
  Transmission,
} from '../../generated/prisma/client.js';
import {
  VEHICLE_YEAR_DESCRIPTION,
  VEHICLE_YEAR_MIN,
} from '../../common/limits.js';
import { ApiBrazilianState } from '../../common/validation/brazilian-state.js';
import { ListingPhotoResponseDto } from '../../photos/dto/listing-photo-response.dto.js';

export type ListingWithRelations = {
  id: string;
  sellerId: string;
  title: string;
  description: string;
  priceCents: number;
  city: string;
  state: string;
  status: ListingStatus;
  createdAt: Date;
  seller: { name: string };
  vehicle: {
    brand: string;
    model: string;
    year: number;
    mileageKm: number;
    fuel: FuelType;
    transmission: Transmission;
  } | null;
  /** Já na ordem de exibição (LISTING_INCLUDE). */
  photos: {
    id: string;
    position: number;
    width: number;
    height: number;
  }[];
};

export class VehicleResponseDto {
  @ApiProperty() brand: string;
  @ApiProperty() model: string;
  @ApiProperty({
    type: 'integer',
    minimum: VEHICLE_YEAR_MIN,
    description: VEHICLE_YEAR_DESCRIPTION,
  })
  year: number;
  @ApiProperty({ type: 'integer', description: 'Quilometragem' })
  mileageKm: number;
  @ApiProperty({ enum: FuelType, enumName: 'FuelType' }) fuel: FuelType;
  @ApiProperty({ enum: Transmission, enumName: 'Transmission' })
  transmission: Transmission;
}

/**
 * Resposta pública do anúncio (GET /listings, GET /listings/:id). Não traz
 * sellerId nem status: a lista pública só mostra anúncios ACTIVE, e ids de
 * usuário não saem em respostas públicas. As rotas do dono usam
 * MyListingResponseDto.
 */
export class ListingResponseDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() sellerName: string;
  @ApiProperty() title: string;
  @ApiProperty() description: string;
  @ApiProperty({ type: 'integer', description: 'Preço em centavos' })
  priceCents: number;
  @ApiProperty() city: string;
  @ApiBrazilianState() state: string;
  @ApiProperty({ type: VehicleResponseDto, nullable: true })
  vehicle: VehicleResponseDto | null;
  @ApiProperty() createdAt: Date;
  @ApiProperty({
    type: [ListingPhotoResponseDto],
    description: 'Na ordem de exibição; a primeira é a capa',
  })
  photos: ListingPhotoResponseDto[];

  static from(
    listing: ListingWithRelations,
    photosBaseUrl: string,
  ): ListingResponseDto {
    return ListingResponseDto.fillPublicFields(
      new ListingResponseDto(),
      listing,
      photosBaseUrl,
    );
  }

  /** Copia campo a campo os dados públicos para o DTO informado. */
  protected static fillPublicFields<T extends ListingResponseDto>(
    dto: T,
    listing: ListingWithRelations,
    photosBaseUrl: string,
  ): T {
    dto.id = listing.id;
    dto.sellerName = listing.seller.name;
    dto.title = listing.title;
    dto.description = listing.description;
    dto.priceCents = listing.priceCents;
    dto.city = listing.city;
    dto.state = listing.state;
    dto.createdAt = listing.createdAt;
    dto.vehicle = listing.vehicle
      ? {
          brand: listing.vehicle.brand,
          model: listing.vehicle.model,
          year: listing.vehicle.year,
          mileageKm: listing.vehicle.mileageKm,
          fuel: listing.vehicle.fuel,
          transmission: listing.vehicle.transmission,
        }
      : null;
    dto.photos = listing.photos.map((photo) =>
      ListingPhotoResponseDto.from(photo, photosBaseUrl),
    );
    return dto;
  }
}
