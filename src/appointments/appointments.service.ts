import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CLOCK } from '../common/clock/clock.js';
import type { Clock } from '../common/clock/clock.js';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import { splitPlatformFee } from '../common/money/platform-fee.js';
import { enqueueEmail } from '../email/email-queue.js';
import type { AppointmentEmailKind } from '../email/email-queue.js';
import { lockUser } from '../common/prisma/lock-user.js';
import { isUniqueViolationOn } from '../common/prisma/prisma-errors.js';
import { BUSINESS_RULES } from '../config/business-rules.js';
import type { BusinessRules } from '../config/business-rules.js';
import type {
  AppointmentStatus,
  ListingStatus,
  Prisma,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppointmentSort } from './appointment-sort.js';
import {
  deadlineFor,
  dueWhere,
  expiredData,
  isDue,
} from './appointment-deadlines.js';
import {
  enqueueEndedNotices,
  expireAndNotify,
} from './appointment-ended-notices.js';
import {
  assertInspectorBookable,
  assertSchedulingWindow,
  slotOccupancyWhere,
} from './appointment-slots.js';
import { APPOINTMENT_INCLUDE } from './appointment.include.js';
import {
  APPOINTMENT_DAILY_MAX,
  APPOINTMENT_DAILY_WINDOW_HOURS,
  APPOINTMENT_DAILY_WINDOW_MS,
  APPOINTMENT_OPEN_TRIPLET_INDEX,
  EXPIRABLE_STATUSES,
  EXPIRING_SLOT_STATUSES,
  OPEN_TRIPLET_STATUSES,
} from './appointments.constants.js';
import { decide, participantOf } from './appointments.state-machine.js';
import type {
  AppointmentAction,
  Participant,
} from './appointments.state-machine.js';
import {
  appointmentResponseFor,
  BuyerAppointmentResponseDto,
  InspectorAppointmentResponseDto,
  SellerAppointmentResponseDto,
} from './dto/appointment-response.dto.js';
import type { AppointmentResponseDto } from './dto/appointment-response.dto.js';
import type { ListAppointmentsQueryDto } from './dto/list-appointments-query.dto.js';
import type { PaginatedAppointmentsResponseDto } from './dto/paginated-appointments-response.dto.js';
import type { CreateAppointmentDto } from './dto/create-appointment.dto.js';
import { InspectionReportResponseDto } from './dto/inspection-report-response.dto.js';
import type { SubmitInspectionReportDto } from './dto/submit-inspection-report.dto.js';
import { MEETING_PLACE_SELECT } from './meeting-place.js';

const NOT_FOUND_MESSAGE = 'Agendamento não encontrado';
const DUPLICATE_MESSAGE =
  'Você já tem um agendamento em andamento para este anúncio com este avaliador';

const PERIOD_ORDER_MESSAGE = 'startsFrom precisa ser anterior a startsBefore';

/** Ordens de GET /appointments, sempre com o id como desempate. */
const LIST_ORDER: Record<
  AppointmentSort,
  Prisma.AppointmentOrderByWithRelationInput[]
> = {
  RECENT: [{ createdAt: 'desc' }, { id: 'desc' }],
  STARTS_AT_ASC: [{ startsAt: 'asc' }, { id: 'asc' }],
};

/** Campo do agendamento que guarda o usuário de cada papel. */
const PARTICIPANT_FIELD: Record<
  Participant,
  'buyerId' | 'sellerId' | 'inspectorUserId'
> = {
  BUYER: 'buyerId',
  SELLER: 'sellerId',
  INSPECTOR: 'inspectorUserId',
};

/** Mensagem de 403 de cada ação com rota. */
export const FORBIDDEN_ACTION_MESSAGE = {
  SELLER_ACCEPT: 'Você não pode aprovar este agendamento',
  SELLER_DECLINE: 'Você não pode recusar este agendamento',
  ACCEPT: 'Você não pode aceitar este agendamento',
  DECLINE: 'Você não pode recusar este agendamento',
  CANCEL: 'Você não pode cancelar este agendamento',
  COMPLETE_WITH_REPORT: 'Você não pode enviar o laudo deste agendamento',
} satisfies Partial<Record<AppointmentAction, string>>;

type RouteAction = keyof typeof FORBIDDEN_ACTION_MESSAGE;

/** O que a transição lê do agendamento antes de decidir. */
type TransitionSnapshot = {
  id: string;
  buyerId: string;
  sellerId: string;
  inspectorUserId: string;
  status: AppointmentStatus;
  startsAt: Date;
  expiresAt: Date | null;
};

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(BUSINESS_RULES) private readonly rules: BusinessRules,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Cria o pedido de avaliação (AWAITING_SELLER: aguarda a aprovação do
   * vendedor), com as checagens na ordem do desenho
   * (docs/appointments-design.md, seções 5 e 11). O anúncio fica travado
   * com FOR SHARE durante a transação, para não sair de ACTIVE no meio.
   */
  async create(
    buyerId: string,
    dto: CreateAppointmentDto,
  ): Promise<BuyerAppointmentResponseDto> {
    const now = this.clock.now();
    const startsAt = new Date(dto.startsAt);
    // O @IsISO8601 aceita formatos (semana, dia ordinal) que o Date não entende.
    if (Number.isNaN(startsAt.getTime())) {
      throw new BadRequestException(
        withCode(
          ErrorCode.INVALID_SCHEDULE,
          'startsAt inválido: use data e hora no formato aaaa-mm-ddThh:mm:ss com fuso (Z ou ±hh:mm)',
        ),
      );
    }
    assertSchedulingWindow(now, startsAt, this.rules.appointmentMinNoticeHours);
    const endsAt = new Date(
      startsAt.getTime() + this.rules.appointmentDurationMinutes * 60_000,
    );

    let appointmentId: string;
    try {
      appointmentId = await this.prisma.$transaction(async (tx) => {
        const [listing] = await tx.$queryRaw<
          { sellerId: string; status: ListingStatus }[]
        >`
          SELECT "sellerId", "status"::text AS "status"
          FROM "Listing" WHERE "id" = ${dto.listingId}
          FOR SHARE`;
        if (!listing || listing.status !== 'ACTIVE') {
          throw new NotFoundException(
            withCode(ErrorCode.LISTING_NOT_FOUND, 'Anúncio não encontrado'),
          );
        }
        if (listing.sellerId === buyerId) {
          throw new ForbiddenException(
            withCode(
              ErrorCode.FORBIDDEN,
              'Você não pode agendar avaliação do seu próprio anúncio',
            ),
          );
        }

        const inspector = await tx.inspectorProfile.findFirst({
          where: { id: dto.inspectorProfileId, verified: true },
          select: {
            userId: true,
            basePriceCents: true,
            ...MEETING_PLACE_SELECT,
          },
        });
        if (!inspector)
          throw new NotFoundException(
            withCode(ErrorCode.INSPECTOR_NOT_FOUND, 'Avaliador não encontrado'),
          );
        if (inspector.userId === buyerId) {
          throw new ForbiddenException(
            withCode(
              ErrorCode.FORBIDDEN,
              'Você não pode agendar uma avaliação consigo mesmo',
            ),
          );
        }
        if (inspector.userId === listing.sellerId) {
          throw new ConflictException(
            withCode(
              ErrorCode.INSPECTOR_UNAVAILABLE,
              'Este avaliador não está disponível para este anúncio',
            ),
          );
        }
        const meetingPlace = assertInspectorBookable(
          inspector,
          this.rules.minInspectionPriceCents,
        );

        // Pedido duplicado antes do horário: com um pedido em andamento, a
        // resposta é sempre a mesma e não revela a agenda do avaliador. A
        // garantia contra corrida é o índice único parcial (P2002 abaixo).
        const duplicate = await tx.appointment.findFirst({
          where: {
            buyerId,
            listingId: dto.listingId,
            inspectorUserId: inspector.userId,
            status: { in: OPEN_TRIPLET_STATUSES },
          },
          select: { id: true },
        });
        if (duplicate)
          throw new ConflictException(
            withCode(ErrorCode.APPOINTMENT_DUPLICATE, DUPLICATE_MESSAGE),
          );

        // Checagem branda: a garantia é a exclusion constraint, aplicada no
        // aceite. ACCEPTED e PAID ocupam sempre; AWAITING_PAYMENT só se não venceu.
        const busy = await tx.appointment.findFirst({
          where: {
            inspectorUserId: inspector.userId,
            startsAt: { lt: endsAt },
            endsAt: { gt: startsAt },
            ...slotOccupancyWhere(now),
          },
          select: { id: true },
        });
        if (busy) {
          throw new ConflictException(
            withCode(
              ErrorCode.SLOT_UNAVAILABLE,
              'O avaliador não está disponível nesse horário',
            ),
          );
        }

        // Última checagem, para os outros erros manterem a prioridade.
        await this.assertDailyLimit(tx, buyerId, now);

        const fee = splitPlatformFee(
          inspector.basePriceCents,
          this.rules.platformFeeBps,
        );
        const created = await tx.appointment.create({
          data: {
            listingId: dto.listingId,
            buyerId,
            sellerId: listing.sellerId,
            inspectorUserId: inspector.userId,
            status: 'AWAITING_SELLER',
            startsAt,
            endsAt,
            expiresAt: deadlineFor('AWAITING_SELLER', now, startsAt),
            priceCents: inspector.basePriceCents,
            platformFeeBps: this.rules.platformFeeBps,
            platformFeeCents: fee.platformFeeCents,
            inspectorPayoutCents: fee.inspectorPayoutCents,
            ...meetingPlace,
            // Do CLOCK, o mesmo relógio da contagem do limite.
            createdAt: now,
          },
          select: { id: true },
        });
        await enqueueEmail(
          tx,
          {
            kind: 'SELLER_REQUEST_PENDING',
            userId: listing.sellerId,
            appointmentId: created.id,
          },
          now,
        );
        return created.id;
      });
    } catch (error) {
      if (isUniqueViolationOn(error, APPOINTMENT_OPEN_TRIPLET_INDEX)) {
        throw new ConflictException(
          withCode(ErrorCode.APPOINTMENT_DUPLICATE, DUPLICATE_MESSAGE),
        );
      }
      throw error;
    }

    const appointment = await this.prisma.appointment.findUniqueOrThrow({
      where: { id: appointmentId },
      include: APPOINTMENT_INCLUDE,
    });
    return BuyerAppointmentResponseDto.from(appointment);
  }

  /**
   * 429 quando a conta já criou, como compradora, o máximo de pedidos da
   * janela, em qualquer estado.
   *
   * O lock da linha do comprador põe os pedidos simultâneos dele em fila, para
   * dois não contarem o mesmo total. A ordem Listing (FOR SHARE) e depois User
   * não fecha ciclo: quem trava User num modo que conflita (os links da conta e
   * a criação do perfil de avaliador) não trava Listing, e as checagens de
   * chave estrangeira usam FOR KEY SHARE, que não conflita.
   */
  private async assertDailyLimit(
    tx: Prisma.TransactionClient,
    buyerId: string,
    now: Date,
  ): Promise<void> {
    await lockUser(tx, buyerId);
    const recent = await tx.appointment.count({
      where: {
        buyerId,
        createdAt: {
          gt: new Date(now.getTime() - APPOINTMENT_DAILY_WINDOW_MS),
        },
      },
    });
    if (recent >= APPOINTMENT_DAILY_MAX) {
      throw new HttpException(
        withCode(
          ErrorCode.APPOINTMENT_DAILY_LIMIT,
          `Você já fez ${APPOINTMENT_DAILY_MAX} pedidos de avaliação nas últimas ${APPOINTMENT_DAILY_WINDOW_HOURS} horas. Tente de novo mais tarde.`,
        ),
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /**
   * Agendamentos em que o usuário participa (ou só num papel, com `as`).
   * O filtro do usuário está sempre no where; cada item sai no formato do
   * papel dele naquele agendamento. O período (startsFrom inclusive,
   * startsBefore exclusive) filtra o startsAt. Ordem estável nas duas opções
   * de sort, com o id como desempate.
   */
  async list(
    userId: string,
    query: ListAppointmentsQueryDto,
  ): Promise<PaginatedAppointmentsResponseDto> {
    const { as, status, page, limit, sort = AppointmentSort.RECENT } = query;
    const from = query.startsFrom ? new Date(query.startsFrom) : undefined;
    const before = query.startsBefore
      ? new Date(query.startsBefore)
      : undefined;
    // Regra entre dois campos: a lista imita o ValidationPipe, e o filtro
    // global a responde como 400 VALIDATION_FAILED. Compara instantes.
    if (from && before && from >= before) {
      throw new BadRequestException([PERIOD_ORDER_MESSAGE]);
    }
    const where: Prisma.AppointmentWhereInput = {
      ...(as
        ? { [PARTICIPANT_FIELD[as]]: userId }
        : {
            OR: [
              { buyerId: userId },
              { sellerId: userId },
              { inspectorUserId: userId },
            ],
          }),
      ...(status && { status }),
      ...((from || before) && { startsAt: { gte: from, lt: before } }),
    };

    const [appointments, total] = await this.prisma.$transaction([
      this.prisma.appointment.findMany({
        where,
        include: APPOINTMENT_INCLUDE,
        orderBy: LIST_ORDER[sort],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.appointment.count({ where }),
    ]);

    return {
      items: appointments.map((appointment) =>
        appointmentResponseFor(
          participantOf(appointment, userId) as Participant,
          appointment,
        ),
      ),
      total,
      page,
      limit,
    };
  }

  /** Detalhe: 404 quando não existe ou quando o usuário não participa (recurso privado). */
  async findOne(id: string, userId: string): Promise<AppointmentResponseDto> {
    const appointment = await this.prisma.appointment.findUnique({
      where: { id },
      include: APPOINTMENT_INCLUDE,
    });
    const role = appointment && participantOf(appointment, userId);
    if (!appointment || !role)
      throw new NotFoundException(
        withCode(ErrorCode.APPOINTMENT_NOT_FOUND, NOT_FOUND_MESSAGE),
      );
    return appointmentResponseFor(role, appointment);
  }

  /**
   * Vendedor aprova o pedido: vai para REQUESTED, com o prazo do avaliador
   * contado da aprovação. O estado e os avisos ao avaliador e ao comprador são
   * gravados na mesma transação, sem o lock do perfil: REQUESTED não ocupa o
   * horário (fora da exclusion constraint).
   */
  async acceptAsSeller(
    id: string,
    userId: string,
  ): Promise<SellerAppointmentResponseDto> {
    const { snapshot, now } = await this.prepare(id, userId, 'SELLER_ACCEPT');
    await this.prisma.$transaction(async (tx) => {
      // Se o estado mudou, o write lança 409 e nada entra na fila.
      await this.write(tx, snapshot, now, {
        status: 'REQUESTED',
        sellerAcceptedAt: now,
        expiresAt: deadlineFor('REQUESTED', now, snapshot.startsAt),
      });
      await enqueueEmail(
        tx,
        {
          kind: 'INSPECTOR_REQUEST_PENDING',
          userId: snapshot.inspectorUserId,
          appointmentId: id,
        },
        now,
      );
      await this.notify(tx, 'REQUEST_APPROVED', id, now, [snapshot.buyerId]);
    });
    return SellerAppointmentResponseDto.from(await this.load(id));
  }

  /**
   * Vendedor recusa o pedido, sem motivo (DECLINED, endedBy SELLER). O estado
   * e o aviso ao comprador são gravados na mesma transação, sem o lock do
   * perfil: DECLINED não ocupa o horário.
   */
  async declineAsSeller(
    id: string,
    userId: string,
  ): Promise<SellerAppointmentResponseDto> {
    const { snapshot, now } = await this.prepare(id, userId, 'SELLER_DECLINE');
    await this.prisma.$transaction(async (tx) => {
      await this.write(tx, snapshot, now, {
        status: 'DECLINED',
        endedBy: 'SELLER',
        endedAt: now,
      });
      await this.notify(tx, 'APPOINTMENT_DECLINED', id, now, [
        snapshot.buyerId,
      ]);
    });
    return SellerAppointmentResponseDto.from(await this.load(id));
  }

  /**
   * Avaliador aceita: o agendamento fica confirmado, sem prazo, e ocupa o
   * horário (a exclusion constraint é a garantia final).
   */
  async accept(
    id: string,
    userId: string,
  ): Promise<InspectorAppointmentResponseDto> {
    const { snapshot, now } = await this.prepare(id, userId, 'ACCEPT');

    await this.prisma.$transaction(async (tx) => {
      // Aceites do mesmo avaliador entram em fila: sem este lock, dois aceites
      // sobrepostos gravam ao mesmo tempo e cada um espera o outro na exclusion
      // constraint (deadlock 40P01, risco 82). Com ele, o segundo vê o primeiro
      // já gravado e recebe o 23P01 (SLOT_UNAVAILABLE). FOR NO KEY UPDATE é o
      // modo mínimo que conflita consigo mesmo, sem bloquear checagens de FK.
      // Invariante: o lock do perfil é sempre a primeira instrução da
      // transação. Quem travasse uma linha de Appointment antes e o perfil
      // depois poderia fechar um ciclo de deadlock com este caminho.
      await tx.$queryRaw`
        SELECT 1 FROM "InspectorProfile" WHERE "userId" = ${snapshot.inspectorUserId}
        FOR NO KEY UPDATE`;

      // Verificação no momento do aceite (o perfil pode ter perdido o verified).
      const profile = await tx.inspectorProfile.findUnique({
        where: { userId: snapshot.inspectorUserId },
        select: { verified: true },
      });
      if (!profile?.verified) {
        throw new ConflictException(
          withCode(
            ErrorCode.INSPECTOR_NOT_VERIFIED,
            'Seu perfil de avaliador precisa estar verificado para aceitar',
          ),
        );
      }

      // Libera horários presos por agendamentos do mesmo avaliador que já
      // venceram e o job ainda não varreu; senão a constraint daria um falso 409.
      // Nunca toca em ACCEPTED nem em PAID (EXPIRE não sai deles).
      await tx.appointment.updateMany({
        // Só os que ocupam horário: AWAITING_SELLER e REQUESTED de outros
        // compradores não entram.
        where: {
          inspectorUserId: snapshot.inspectorUserId,
          ...dueWhere(now, EXPIRING_SLOT_STATUSES),
        },
        data: expiredData(now),
      });

      // Uma violação 23P01 aqui sobe até o filtro global (409).
      await this.write(tx, snapshot, now, {
        status: 'ACCEPTED',
        acceptedAt: now,
        expiresAt: null,
      });
      await this.notify(tx, 'APPOINTMENT_CONFIRMED', id, now, [
        snapshot.buyerId,
        snapshot.sellerId,
      ]);
    });

    return InspectorAppointmentResponseDto.from(await this.load(id));
  }

  /**
   * Avaliador recusa o pedido. O estado e os avisos ao comprador e ao vendedor
   * são gravados na mesma transação, sem o lock do perfil: DECLINED não ocupa o
   * horário.
   */
  async decline(
    id: string,
    userId: string,
  ): Promise<InspectorAppointmentResponseDto> {
    const { snapshot, now } = await this.prepare(id, userId, 'DECLINE');
    await this.prisma.$transaction(async (tx) => {
      await this.write(tx, snapshot, now, {
        status: 'DECLINED',
        endedBy: 'INSPECTOR',
        endedAt: now,
      });
      await this.notify(tx, 'APPOINTMENT_DECLINED', id, now, [
        snapshot.buyerId,
        snapshot.sellerId,
      ]);
    });
    return InspectorAppointmentResponseDto.from(await this.load(id));
  }

  /**
   * Qualquer participante cancela antes do pagamento. O estado e os avisos a
   * quem não cancelou são gravados na mesma transação, sem o lock do perfil:
   * CANCELLED não ocupa o horário.
   */
  async cancel(id: string, userId: string): Promise<AppointmentResponseDto> {
    const { snapshot, now, role } = await this.prepare(id, userId, 'CANCEL');
    await this.prisma.$transaction(async (tx) => {
      await this.write(tx, snapshot, now, {
        status: 'CANCELLED',
        endedBy: role,
        endedAt: now,
      });
      // Lidas depois da gravação, já com a linha travada por esta transação.
      const { sellerAcceptedAt, acceptedAt } =
        await tx.appointment.findUniqueOrThrow({
          where: { id },
          select: { sellerAcceptedAt: true, acceptedAt: true },
        });
      await enqueueEndedNotices(
        tx,
        'APPOINTMENT_CANCELLED',
        role,
        [{ ...snapshot, sellerAcceptedAt, acceptedAt }],
        now,
      );
    });
    return appointmentResponseFor(role, await this.load(id));
  }

  /**
   * Avaliador envia o laudo de um ACCEPTED, a partir do startsAt, e o
   * agendamento vai para COMPLETED. O status muda primeiro, filtrado pelo
   * estado lido: quem perde a corrida (outro envio, um cancelamento) recebe
   * 409 sem inserir nada. Sem o lock do perfil: COMPLETED não ocupa o horário.
   */
  async submitReport(
    id: string,
    userId: string,
    dto: SubmitInspectionReportDto,
  ): Promise<InspectorAppointmentResponseDto> {
    const { snapshot, now } = await this.prepare(
      id,
      userId,
      'COMPLETE_WITH_REPORT',
    );
    if (now < snapshot.startsAt) {
      throw new ConflictException(
        withCode(
          ErrorCode.REPORT_TOO_EARLY,
          'O laudo só pode ser enviado a partir do horário de início da avaliação',
        ),
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await this.write(tx, snapshot, now, { status: 'COMPLETED' });
      await tx.inspectionReport.create({
        data: {
          appointmentId: id,
          conclusion: dto.conclusion,
          createdAt: now,
          items: {
            create: dto.items.map(({ item, result, note }) => ({
              item,
              result,
              note: note || null,
            })),
          },
        },
      });
      await this.notify(tx, 'REPORT_READY', id, now, [snapshot.buyerId]);
    });

    return InspectorAppointmentResponseDto.from(await this.load(id));
  }

  /**
   * O laudo, para qualquer um dos três participantes. Quem não participa
   * recebe o mesmo 404 de um agendamento que não existe, com ou sem laudo.
   */
  async getReport(
    id: string,
    userId: string,
  ): Promise<InspectionReportResponseDto> {
    const appointment = await this.prisma.appointment.findUnique({
      where: { id },
      select: {
        buyerId: true,
        sellerId: true,
        inspectorUserId: true,
        report: {
          select: {
            appointmentId: true,
            conclusion: true,
            createdAt: true,
            items: { select: { item: true, result: true, note: true } },
          },
        },
      },
    });
    if (!appointment || !participantOf(appointment, userId))
      throw new NotFoundException(
        withCode(ErrorCode.APPOINTMENT_NOT_FOUND, NOT_FOUND_MESSAGE),
      );
    if (!appointment.report)
      throw new NotFoundException(
        withCode(ErrorCode.REPORT_NOT_FOUND, 'Laudo não encontrado'),
      );
    return InspectionReportResponseDto.from(appointment.report);
  }

  /**
   * Checagens comuns às ações, na ordem do desenho: 404 se não participa,
   * 403 se o papel não pode, 409 se o estado não permite e 409 se o prazo
   * venceu. No prazo vencido, grava EXPIRED e os avisos numa transação própria,
   * confirmada antes de lançar o 409, para o rollback não desfazer a expiração.
   */
  private async prepare(id: string, userId: string, action: RouteAction) {
    const now = this.clock.now();
    const snapshot: TransitionSnapshot | null =
      await this.prisma.appointment.findUnique({
        where: { id },
        select: {
          id: true,
          buyerId: true,
          sellerId: true,
          inspectorUserId: true,
          status: true,
          startsAt: true,
          expiresAt: true,
        },
      });
    const role = snapshot && participantOf(snapshot, userId);
    if (!snapshot || !role)
      throw new NotFoundException(
        withCode(ErrorCode.APPOINTMENT_NOT_FOUND, NOT_FOUND_MESSAGE),
      );

    const decision = decide(role, action, snapshot.status);
    if (!decision.ok) {
      throw decision.reason === 'FORBIDDEN_ACTOR'
        ? new ForbiddenException(
            withCode(ErrorCode.FORBIDDEN, FORBIDDEN_ACTION_MESSAGE[action]),
          )
        : new ConflictException(
            withCode(
              ErrorCode.INVALID_STATE,
              'Ação não permitida no estado atual',
            ),
          );
    }

    if (isDue(snapshot.status, snapshot.expiresAt, now)) {
      await expireAndNotify(
        this.prisma,
        { id, ...dueWhere(now, snapshot.status) },
        now,
      );
      throw new ConflictException(
        withCode(
          ErrorCode.APPOINTMENT_EXPIRED,
          'O prazo para esta ação expirou',
        ),
      );
    }

    return { snapshot, now, role };
  }

  /**
   * Grava a transição só se o estado ainda for o lido e o prazo não tiver
   * vencido (proteção contra corrida). Nada alterado: 409.
   */
  private async write(
    db: Pick<PrismaService, 'appointment'>,
    snapshot: TransitionSnapshot,
    now: Date,
    data: Prisma.AppointmentUpdateManyMutationInput,
  ): Promise<void> {
    const { count } = await db.appointment.updateMany({
      where: {
        id: snapshot.id,
        status: snapshot.status,
        ...(EXPIRABLE_STATUSES.includes(snapshot.status) && {
          expiresAt: { gt: now },
        }),
      },
      data,
    });
    if (count === 0) {
      throw new ConflictException(
        withCode(
          ErrorCode.STATE_CHANGED,
          'O agendamento mudou de estado; recarregue e tente novamente',
        ),
      );
    }
  }

  /**
   * Põe o aviso na fila para cada destinatário. Chame com o `tx` que gravou o
   * estado, depois da gravação: quem não muda o estado não avisa.
   */
  private async notify(
    db: Pick<PrismaService, 'emailMessage'>,
    kind: AppointmentEmailKind,
    appointmentId: string,
    now: Date,
    userIds: string[],
  ): Promise<void> {
    for (const userId of userIds) {
      await enqueueEmail(db, { kind, userId, appointmentId }, now);
    }
  }

  private load(id: string) {
    return this.prisma.appointment.findUniqueOrThrow({
      where: { id },
      include: APPOINTMENT_INCLUDE,
    });
  }
}
