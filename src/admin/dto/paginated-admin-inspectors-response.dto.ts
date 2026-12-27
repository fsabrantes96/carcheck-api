import type { AdminInspectorResponseDto } from './admin-inspector-response.dto.js';

export class PaginatedAdminInspectorsResponseDto {
  items: AdminInspectorResponseDto[];
  total: number;
  page: number;
  limit: number;
}
