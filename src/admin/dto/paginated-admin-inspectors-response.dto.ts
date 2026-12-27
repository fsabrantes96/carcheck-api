import { ApiProperty } from '@nestjs/swagger';
import { AdminInspectorResponseDto } from './admin-inspector-response.dto.js';

/** Página de GET /admin/inspectors. */
export class PaginatedAdminInspectorsResponseDto {
  @ApiProperty({ type: AdminInspectorResponseDto, isArray: true })
  items: AdminInspectorResponseDto[];

  @ApiProperty({
    type: 'integer',
    description: 'Total de perfis com o status pedido, em todas as páginas',
  })
  total: number;
  @ApiProperty({ type: 'integer' }) page: number;
  @ApiProperty({ type: 'integer' }) limit: number;
}
