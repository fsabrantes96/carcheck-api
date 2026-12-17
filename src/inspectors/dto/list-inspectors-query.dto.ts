import { PageQueryDto } from '../../common/dto/page-query.dto.js';
import { InspectorSort } from '../inspector-sort.js';

export class ListInspectorsQueryDto extends PageQueryDto {
  city?: string;

  state?: string;

  sort?: InspectorSort = InspectorSort.RECENT;
}
