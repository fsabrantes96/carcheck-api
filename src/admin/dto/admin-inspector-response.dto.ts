import { ApiProperty } from '@nestjs/swagger';
import { InspectorAddressResponseDto } from '../../inspectors/dto/inspector-address-response.dto.js';
import { InspectorResponseDto } from '../../inspectors/dto/inspector-response.dto.js';
import type { InspectorWithUser } from '../../inspectors/dto/inspector-response.dto.js';
import { AdminInspectorChangeDto } from './admin-inspector-change.dto.js';

export type AdminInspectorProfile = InspectorWithUser & {
  createdAt: Date;
  user: { email: string; emailVerifiedAt: Date | null };
  /** Só o registro mais recente, ou nenhum. */
  verifications: {
    verified: boolean;
    createdAt: Date;
    admin: { name: string };
  }[];
};

/**
 * O perfil como o administrador o vê: os campos públicos mais o contato, o
 * endereço completo e o que ajuda a decidir sobre a verificação.
 */
export class AdminInspectorResponseDto extends InspectorResponseDto {
  @ApiProperty({ format: 'email' }) email: string;
  @ApiProperty({ description: 'O e-mail da conta foi confirmado' })
  emailVerified: boolean;
  @ApiProperty({
    type: InspectorAddressResponseDto,
    nullable: true,
    description: 'Endereço completo, ou null se o perfil não tem endereço',
  })
  address: InspectorAddressResponseDto | null;
  @ApiProperty({ description: 'Quando o perfil foi criado' })
  createdAt: Date;
  @ApiProperty({
    type: 'integer',
    description: 'Avaliações confirmadas (ACCEPTED) que ainda não começaram',
  })
  upcomingAppointments: number;
  @ApiProperty({
    type: AdminInspectorChangeDto,
    nullable: true,
    description:
      'Última mudança da verificação feita por estas rotas, ou null se não há registro',
  })
  lastChange: AdminInspectorChangeDto | null;

  static fromProfile(
    profile: AdminInspectorProfile,
    upcomingAppointments: number,
  ): AdminInspectorResponseDto {
    const dto = InspectorResponseDto.fillPublicFields(
      new AdminInspectorResponseDto(),
      profile,
    );
    dto.email = profile.user.email;
    dto.emailVerified = profile.user.emailVerifiedAt !== null;
    dto.address = InspectorAddressResponseDto.from(profile);
    dto.createdAt = profile.createdAt;
    dto.upcomingAppointments = upcomingAppointments;
    const [change] = profile.verifications;
    dto.lastChange = change
      ? {
          verified: change.verified,
          at: change.createdAt,
          adminName: change.admin.name,
        }
      : null;
    return dto;
  }
}
