import { ApiProperty } from '@nestjs/swagger';
import { InspectorResponseDto } from './inspector-response.dto.js';

/** Página de GET /inspectors: só avaliadores que podem receber pedido. */
export class PaginatedInspectorsResponseDto {
  @ApiProperty({ type: InspectorResponseDto, isArray: true })
  items: InspectorResponseDto[];

  @ApiProperty({
    type: 'integer',
    description:
      'Total de avaliadores que podem receber pedido, em todas as páginas',
  })
  total: number;
  @ApiProperty({ type: 'integer' }) page: number;
  @ApiProperty({ type: 'integer' }) limit: number;
}
