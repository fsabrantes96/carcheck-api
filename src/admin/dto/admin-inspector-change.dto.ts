import { ApiProperty } from '@nestjs/swagger';

/** O registro mais recente de verificação de um perfil. */
export class AdminInspectorChangeDto {
  @ApiProperty({ description: 'true: verificou; false: tirou a verificação' })
  verified: boolean;
  @ApiProperty() at: Date;
  @ApiProperty({ description: 'Nome do administrador que fez a mudança' })
  adminName: string;
}
