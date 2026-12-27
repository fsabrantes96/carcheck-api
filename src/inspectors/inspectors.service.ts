import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import {
  isPrismaError,
  PRISMA_UNIQUE_VIOLATION,
} from '../common/prisma/prisma-errors.js';
import { BUSINESS_RULES } from '../config/business-rules.js';
import type { BusinessRules } from '../config/business-rules.js';
import { enqueueEmails } from '../email/email-queue.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateInspectorProfileDto } from './dto/create-inspector-profile.dto.js';
import type { ListInspectorsQueryDto } from './dto/list-inspectors-query.dto.js';
import type { InspectorAddressColumns } from './dto/inspector-address-response.dto.js';
import type { InspectorAddressDto } from './dto/inspector-address.dto.js';
import { InspectorResponseDto } from './dto/inspector-response.dto.js';
import { MyInspectorProfileResponseDto } from './dto/my-inspector-profile-response.dto.js';
import type { PaginatedInspectorsResponseDto } from './dto/paginated-inspectors-response.dto.js';
import { UpdateInspectorProfileDto } from './dto/update-inspector-profile.dto.js';
import { InspectorSort } from './inspector-sort.js';

/** Desempate por id: sem ele, perfis com o mesmo createdAt repetem ou somem entre páginas. */
const STABLE_ORDER: Prisma.InspectorProfileOrderByWithRelationInput[] = [
  { createdAt: 'desc' },
  { id: 'desc' },
];

/** Menor preço primeiro; o resto repete a ordem padrão, que desempata por id. */
const PRICE_ORDER: Prisma.InspectorProfileOrderByWithRelationInput[] = [
  { basePriceCents: 'asc' },
  ...STABLE_ORDER,
];

/** No PATCH, o local da avaliação muda inteiro ou não muda. */
export const PLACE_FIELDS_TOGETHER =
  'city, state e address precisam ser enviados juntos';

/** O endereço do DTO nas colunas do perfil; complement vazio vira null. */
function addressColumns(address: InspectorAddressDto): InspectorAddressColumns {
  return {
    addressStreet: address.street,
    addressNumber: address.number,
    addressComplement: address.complement || null,
    addressNeighborhood: address.neighborhood,
    addressZipCode: address.zipCode,
  };
}

@Injectable()
export class InspectorsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(BUSINESS_RULES) private readonly rules: BusinessRules,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async create(
    userId: string,
    dto: CreateInspectorProfileDto,
  ): Promise<InspectorResponseDto> {
    this.assertMinimumPrice(dto.basePriceCents);
    const exists = await this.prisma.inspectorProfile.findUnique({
      where: { userId },
    });
    if (exists)
      throw new ConflictException(
        withCode(
          ErrorCode.INSPECTOR_PROFILE_EXISTS,
          'Você já possui perfil de avaliador',
        ),
      );

    let profile;
    try {
      profile = await this.prisma.$transaction(async (tx) => {
        const created = await tx.inspectorProfile.create({
          data: {
            bio: dto.bio,
            specialties: dto.specialties,
            city: dto.city,
            state: dto.state,
            ...addressColumns(dto.address),
            serviceRadiusKm: dto.serviceRadiusKm,
            basePriceCents: dto.basePriceCents,
            userId,
          },
          include: { user: true },
        });
        await tx.user.update({
          where: { id: userId },
          data: { roles: { push: 'INSPECTOR' } },
        });
        await this.notifyAdmins(tx);
        return created;
      });
    } catch (error) {
      // Corrida: outra requisição criou o perfil depois da checagem.
      if (isPrismaError(error, PRISMA_UNIQUE_VIOLATION)) {
        throw new ConflictException(
          withCode(
            ErrorCode.INSPECTOR_PROFILE_EXISTS,
            'Você já possui perfil de avaliador',
          ),
        );
      }
      throw error;
    }

    return InspectorResponseDto.from(profile);
  }

  async findMine(userId: string): Promise<MyInspectorProfileResponseDto> {
    const profile = await this.prisma.inspectorProfile.findUnique({
      where: { userId },
      include: { user: true },
    });
    if (!profile)
      throw new NotFoundException(
        withCode(
          ErrorCode.INSPECTOR_PROFILE_NOT_FOUND,
          'Perfil de avaliador não encontrado',
        ),
      );
    return MyInspectorProfileResponseDto.fromOwnProfile(
      profile,
      this.rules.platformFeeBps,
    );
  }

  async update(
    userId: string,
    dto: UpdateInspectorProfileDto,
  ): Promise<InspectorResponseDto> {
    // Só confere o preço quando ele vem no corpo: um perfil antigo abaixo do
    // mínimo continua editável nos outros campos.
    if (dto.basePriceCents !== undefined)
      this.assertMinimumPrice(dto.basePriceCents);
    // O local da avaliação muda inteiro: os pedidos copiam os três juntos.
    // A regra fica aqui, e não num validador do DTO, para vir depois do preço.
    // A lista imita o ValidationPipe: o filtro global a responde como 400
    // VALIDATION_FAILED, com a mensagem em errors.
    const placeFields = [dto.city, dto.state, dto.address].filter(
      (field) => field !== undefined,
    );
    if (placeFields.length !== 0 && placeFields.length !== 3)
      throw new BadRequestException([PLACE_FIELDS_TOGETHER]);
    const exists = await this.prisma.inspectorProfile.findUnique({
      where: { userId },
    });
    if (!exists)
      throw new NotFoundException(
        withCode(
          ErrorCode.INSPECTOR_PROFILE_NOT_FOUND,
          'Perfil de avaliador não encontrado',
        ),
      );

    // Campo a campo: só o que o DTO declara chega ao Prisma. Campos ausentes
    // ficam undefined, e o Prisma não os altera (update parcial).
    const profile = await this.prisma.inspectorProfile.update({
      where: { userId },
      data: {
        bio: dto.bio,
        specialties: dto.specialties,
        city: dto.city,
        state: dto.state,
        // O endereço é trocado inteiro: sem complement, o antigo é apagado.
        ...(dto.address && addressColumns(dto.address)),
        serviceRadiusKm: dto.serviceRadiusKm,
        basePriceCents: dto.basePriceCents,
      },
      include: { user: true },
    });
    return InspectorResponseDto.from(profile);
  }

  /**
   * Lista quem pode receber pedido: aplica as condições do perfil que o
   * POST /appointments exige (verificado, com endereço e com preço base a
   * partir do mínimo). Ela não sabe quem é o comprador nem qual é o anúncio:
   * o pedido ainda recusa o avaliador que é o próprio comprador (403) e o que
   * é o vendedor do anúncio (409 INSPECTOR_UNAVAILABLE).
   */
  async findAllVerified(
    query: ListInspectorsQueryDto,
  ): Promise<PaginatedInspectorsResponseDto> {
    const { page, limit, city, state, sort = InspectorSort.RECENT } = query;
    const where: Prisma.InspectorProfileWhereInput = {
      verified: true,
      // O CHECK InspectorProfile_address_chk garante rua, número, bairro e CEP
      // todos preenchidos ou todos nulos: o bairro basta para saber se há endereço.
      addressNeighborhood: { not: null },
      basePriceCents: { gte: this.rules.minInspectionPriceCents },
      // A mesma comparação do GET /listings; o trim da cidade é só daqui.
      ...(city && { city: { equals: city, mode: 'insensitive' } }),
      ...(state && { state: state.toUpperCase() }),
    };

    const [profiles, total] = await this.prisma.$transaction([
      this.prisma.inspectorProfile.findMany({
        where,
        // Rota pública: do usuário, só o nome sai do banco.
        include: { user: { select: { name: true } } },
        orderBy: sort === InspectorSort.PRICE_ASC ? PRICE_ORDER : STABLE_ORDER,
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.inspectorProfile.count({ where }),
    ]);

    return {
      items: profiles.map((p) => InspectorResponseDto.from(p)),
      total,
      page,
      limit,
    };
  }

  /** Perfil público: o não verificado responde o mesmo 404 do inexistente. */
  async findOne(id: string): Promise<InspectorResponseDto> {
    const profile = await this.prisma.inspectorProfile.findFirst({
      where: { id, verified: true },
      // Rota pública: do usuário, só o nome sai do banco.
      include: { user: { select: { name: true } } },
    });
    if (!profile)
      throw new NotFoundException(
        withCode(ErrorCode.INSPECTOR_NOT_FOUND, 'Avaliador não encontrado'),
      );
    return InspectorResponseDto.from(profile);
  }

  /** Põe na fila o aviso de perfil novo a cada administrador confirmado. */
  private async notifyAdmins(tx: Prisma.TransactionClient): Promise<void> {
    const admins = await tx.user.findMany({
      where: { roles: { has: 'ADMIN' }, emailVerifiedAt: { not: null } },
      select: { id: true },
    });
    await enqueueEmails(
      tx,
      admins.map(({ id }) => ({
        kind: 'INSPECTOR_PROFILE_PENDING' as const,
        userId: id,
      })),
      this.clock.now(),
    );
  }

  /** 400 se o preço base estiver abaixo de MIN_INSPECTION_PRICE_CENTS. */
  private assertMinimumPrice(basePriceCents: number): void {
    const min = this.rules.minInspectionPriceCents;
    if (basePriceCents < min) {
      const reais = (min / 100).toFixed(2).replace('.', ',');
      throw new BadRequestException(
        withCode(
          ErrorCode.PRICE_BELOW_MINIMUM,
          `O preço base precisa ser de pelo menos ${min} centavos (R$ ${reais})`,
        ),
      );
    }
  }
}
