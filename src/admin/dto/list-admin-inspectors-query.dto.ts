import { PageQueryDto } from '../../common/dto/page-query.dto.js';
import type { AdminInspectorStatus } from '../admin-inspector-status.js';

export class ListAdminInspectorsQueryDto extends PageQueryDto {
  status: AdminInspectorStatus;
}
