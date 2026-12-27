import { Inject, Injectable } from '@nestjs/common';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdminInspectorResponseDto } from './dto/admin-inspector-response.dto.js';
import type { ListAdminInspectorsQueryDto } from './dto/list-admin-inspectors-query.dto.js';
import type { PaginatedAdminInspectorsResponseDto } from './dto/paginated-admin-inspectors-response.dto.js';

@Injectable()
export class AdminInspectorsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  list({
    page,
    limit,
  }: ListAdminInspectorsQueryDto): Promise<PaginatedAdminInspectorsResponseDto> {
    return Promise.resolve({ items: [], total: 0, page, limit });
  }

  verify(
    _profileId: string,
    _adminId: string,
  ): Promise<AdminInspectorResponseDto> {
    return Promise.resolve(new AdminInspectorResponseDto());
  }

  unverify(
    _profileId: string,
    _adminId: string,
  ): Promise<AdminInspectorResponseDto> {
    return Promise.resolve(new AdminInspectorResponseDto());
  }
}
