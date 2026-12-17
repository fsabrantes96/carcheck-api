import { ApiProperty } from '@nestjs/swagger';
import { SERVICE_RADIUS_DESCRIPTION } from '../../common/limits.js';
import { ApiBrazilianState } from '../../common/validation/brazilian-state.js';
import { Specialty } from '../../generated/prisma/client.js';
import type { InspectorAddressColumns } from './inspector-address-response.dto.js';

export type InspectorWithUser = InspectorAddressColumns & {
  id: string;
  bio: string;
  specialties: Specialty[];
  city: string;
  state: string;
  serviceRadiusKm: number;
  basePriceCents: number;
  verified: boolean;
  user: { name: string };
};

/**
 * Perfil público do avaliador (GET /inspectors e GET /inspectors/:id). Sem comissão nem repasse; do
 * endereço, só o bairro.
 */
export class InspectorResponseDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Id do perfil do avaliador (não é id de usuário)',
  })
  id: string;
  @ApiProperty() name: string;
  @ApiProperty() bio: string;
  @ApiProperty({ enum: Specialty, enumName: 'Specialty', isArray: true })
  specialties: Specialty[];
  @ApiProperty() city: string;
  @ApiBrazilianState() state: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Bairro do avaliador, ou null se o perfil não tem endereço. O endereço completo não é público',
  })
  neighborhood: string | null;
  @ApiProperty({
    type: 'integer',
    deprecated: true,
    description: SERVICE_RADIUS_DESCRIPTION,
  })
  serviceRadiusKm: number;
  @ApiProperty({ type: 'integer', description: 'Preço base em centavos' })
  basePriceCents: number;
  @ApiProperty() verified: boolean;

  static from(profile: InspectorWithUser): InspectorResponseDto {
    return InspectorResponseDto.fillPublicFields(
      new InspectorResponseDto(),
      profile,
    );
  }

  /** Copia campo a campo os dados públicos para o DTO informado. */
  protected static fillPublicFields<T extends InspectorResponseDto>(
    dto: T,
    profile: InspectorWithUser,
  ): T {
    dto.id = profile.id;
    dto.name = profile.user.name;
    dto.bio = profile.bio;
    dto.specialties = profile.specialties;
    dto.city = profile.city;
    dto.state = profile.state;
    dto.neighborhood = profile.addressNeighborhood;
    dto.serviceRadiusKm = profile.serviceRadiusKm;
    dto.basePriceCents = profile.basePriceCents;
    dto.verified = profile.verified;
    return dto;
  }
}
