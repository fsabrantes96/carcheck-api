import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { PageQueryDto } from '../../common/dto/page-query.dto.js';
import { AdminInspectorStatus } from '../admin-inspector-status.js';

export class ListAdminInspectorsQueryDto extends PageQueryDto {
  @ApiProperty({
    enum: AdminInspectorStatus,
    enumName: 'AdminInspectorStatus',
    description:
      'PENDING: sem verificação, do perfil mais antigo para o mais novo. VERIFIED: verificados, do mais novo para o mais antigo',
  })
  @IsIn(Object.values(AdminInspectorStatus))
  status: AdminInspectorStatus;
}
