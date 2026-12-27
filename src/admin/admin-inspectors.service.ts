import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import { enqueueEmail } from '../email/email-queue.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdminInspectorStatus } from './admin-inspector-status.js';
import { AdminInspectorResponseDto } from './dto/admin-inspector-response.dto.js';
import type { AdminInspectorProfile } from './dto/admin-inspector-response.dto.js';
import type { ListAdminInspectorsQueryDto } from './dto/list-admin-inspectors-query.dto.js';
import type { PaginatedAdminInspectorsResponseDto } from './dto/paginated-admin-inspectors-response.dto.js';

/** Do usuário e do administrador, só o que a resposta mostra sai do banco. */
const PROFILE_INCLUDE = {
  user: { select: { name: true, email: true, emailVerifiedAt: true } },
  verifications: {
    select: {
      verified: true,
      createdAt: true,
      admin: { select: { name: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
  },
} satisfies Prisma.InspectorProfileInclude;

/** Pela criação do perfil; o id desempata, para a paginação não repetir. */
const ORDER: Record<
  AdminInspectorStatus,
  Prisma.InspectorProfileOrderByWithRelationInput[]
> = {
  PENDING: [{ createdAt: 'asc' }, { id: 'asc' }],
  VERIFIED: [{ createdAt: 'desc' }, { id: 'desc' }],
};

@Injectable()
export class AdminInspectorsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list({
    status,
    page,
    limit,
  }: ListAdminInspectorsQueryDto): Promise<PaginatedAdminInspectorsResponseDto> {
    const where = { verified: status === AdminInspectorStatus.VERIFIED };
    const [profiles, total] = await this.prisma.$transaction([
      this.prisma.inspectorProfile.findMany({
        where,
        include: PROFILE_INCLUDE,
        orderBy: ORDER[status],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.inspectorProfile.count({ where }),
    ]);
    return { items: await this.toDtos(profiles), total, page, limit };
  }

  verify(
    profileId: string,
    adminId: string,
  ): Promise<AdminInspectorResponseDto> {
    return this.change(profileId, adminId, true);
  }

  /** Não toca nos agendamentos: os ACCEPTED continuam. */
  unverify(
    profileId: string,
    adminId: string,
  ): Promise<AdminInspectorResponseDto> {
    return this.change(profileId, adminId, false);
  }

  private async change(
    profileId: string,
    adminId: string,
    verified: boolean,
  ): Promise<AdminInspectorResponseDto> {
    await this.prisma.$transaction(async (tx) => {
      // O mesmo lock do accept, e como primeira instrução (risco 82): as duas
      // mudanças e o aceite entram em fila pelo perfil.
      await tx.$queryRaw`
        SELECT 1 FROM "InspectorProfile" WHERE "id" = ${profileId}
        FOR NO KEY UPDATE`;

      // Lido depois do lock: vê o que a transação da frente gravou.
      const profile = await tx.inspectorProfile.findUnique({
        where: { id: profileId },
        select: { userId: true, verified: true },
      });
      if (!profile)
        throw new NotFoundException(
          withCode(ErrorCode.INSPECTOR_NOT_FOUND, 'Avaliador não encontrado'),
        );
      if (profile.verified === verified)
        throw new ConflictException(
          withCode(
            ErrorCode.INVALID_STATE,
            verified
              ? 'Este avaliador já está verificado'
              : 'Este avaliador não está verificado',
          ),
        );

      // Também depois do lock, para a ordem dos registros ser a das mudanças.
      const now = this.clock.now();
      await tx.inspectorProfile.update({
        where: { id: profileId },
        data: { verified },
      });
      await tx.inspectorVerification.create({
        data: { profileId, adminId, verified, createdAt: now },
      });
      if (verified) {
        await enqueueEmail(
          tx,
          { kind: 'INSPECTOR_PROFILE_VERIFIED', userId: profile.userId },
          now,
        );
      }
    });

    const updated = await this.prisma.inspectorProfile.findUniqueOrThrow({
      where: { id: profileId },
      include: PROFILE_INCLUDE,
    });
    const [dto] = await this.toDtos([updated]);
    return dto!;
  }

  /** As avaliações futuras de todos os perfis saem numa consulta só. */
  private async toDtos(
    profiles: (AdminInspectorProfile & { userId: string })[],
  ): Promise<AdminInspectorResponseDto[]> {
    const counts = await this.prisma.appointment.groupBy({
      by: ['inspectorUserId'],
      where: {
        inspectorUserId: { in: profiles.map((profile) => profile.userId) },
        status: 'ACCEPTED',
        startsAt: { gt: this.clock.now() },
      },
      _count: { _all: true },
    });
    const upcoming = new Map(
      counts.map((row) => [row.inspectorUserId, row._count._all]),
    );
    return profiles.map((profile) =>
      AdminInspectorResponseDto.fromProfile(
        profile,
        upcoming.get(profile.userId) ?? 0,
      ),
    );
  }
}
