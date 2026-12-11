import { ApiProperty } from '@nestjs/swagger';
import { splitPlatformFee } from '../../common/money/platform-fee.js';
import { InspectorAddressResponseDto } from './inspector-address-response.dto.js';
import { InspectorResponseDto } from './inspector-response.dto.js';
import type { InspectorWithUser } from './inspector-response.dto.js';

/**
 * Perfil do próprio avaliador (GET /inspectors/me): os campos públicos mais o
 * endereço completo, a comissão atual da plataforma e o repasse estimado sobre
 * o preço base. Só o avaliador vê esses valores; a lista pública não os traz.
 */
export class MyInspectorProfileResponseDto extends InspectorResponseDto {
  @ApiProperty({
    type: InspectorAddressResponseDto,
    nullable: true,
    description: 'Endereço completo, ou null se o perfil não tem endereço',
  })
  address: InspectorAddressResponseDto | null;

  @ApiProperty({
    type: 'integer',
    example: 1000,
    description: 'Comissão atual da plataforma em pontos-base (1000 = 10%)',
  })
  platformFeeBps: number;

  @ApiProperty({
    type: 'integer',
    example: 13500,
    description:
      'Repasse estimado em centavos sobre o preço base, com a comissão atual',
  })
  estimatedPayoutCents: number;

  static fromOwnProfile(
    profile: InspectorWithUser,
    platformFeeBps: number,
  ): MyInspectorProfileResponseDto {
    const dto = InspectorResponseDto.fillPublicFields(
      new MyInspectorProfileResponseDto(),
      profile,
    );
    dto.address = InspectorAddressResponseDto.from(profile);
    dto.platformFeeBps = platformFeeBps;
    dto.estimatedPayoutCents = splitPlatformFee(
      profile.basePriceCents,
      platformFeeBps,
    ).inspectorPayoutCents;
    return dto;
  }
}
