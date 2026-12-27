import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { attempt } from '../../test/support/attempt.js';
import type { Attempt } from '../../test/support/attempt.js';
import { rejectionCode } from '../../test/support/error-code.js';
import { FakeClock } from '../../test/support/fake-clock.js';
import {
  exclusionViolationFromModelQuery,
  partialUniqueViolation,
} from '../../test/support/prisma-error-fixtures.js';
import type { BusinessRules } from '../config/business-rules.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  AppointmentsService,
  FORBIDDEN_ACTION_MESSAGE,
} from './appointments.service.js';
import {
  BuyerAppointmentResponseDto,
  InspectorAppointmentResponseDto,
  SellerAppointmentResponseDto,
} from './dto/appointment-response.dto.js';
import type { CreateAppointmentDto } from './dto/create-appointment.dto.js';
import { ListAppointmentsQueryDto } from './dto/list-appointments-query.dto.js';
import type { SubmitInspectionReportDto } from './dto/submit-inspection-report.dto.js';

const NOW = '2030-01-01T12:00:00.000Z';
const LISTING_ID = '11111111-1111-4111-8111-111111111111';
const PROFILE_ID = '22222222-2222-4222-8222-222222222222';

const rules: BusinessRules = {
  platformFeeBps: 1000,
  minInspectionPriceCents: 5000,
  appointmentDurationMinutes: 60,
  appointmentMinNoticeHours: 24,
};

function dto(
  overrides: Partial<CreateAppointmentDto> = {},
): CreateAppointmentDto {
  return {
    listingId: LISTING_ID,
    inspectorProfileId: PROFILE_ID,
    startsAt: '2030-01-03T12:00:00.000Z',
    ...overrides,
  };
}

/** Agendamento carregado com APPOINTMENT_INCLUDE, como o Prisma devolve. */
function loadedAppointment(overrides: Record<string, unknown> = {}) {
  return {
    id: 'a1',
    listingId: LISTING_ID,
    buyerId: 'buyer',
    sellerId: 'seller',
    inspectorUserId: 'inspector',
    status: 'REQUESTED',
    startsAt: new Date('2030-01-03T12:00:00.000Z'),
    endsAt: new Date('2030-01-03T13:00:00.000Z'),
    expiresAt: new Date('2030-01-02T12:00:00.000Z'),
    meetingAddress: null,
    meetingNeighborhood: null,
    meetingCity: null,
    meetingState: null,
    priceCents: 15000,
    platformFeeBps: 1000,
    platformFeeCents: 1500,
    inspectorPayoutCents: 13500,
    sellerAcceptedAt: null,
    acceptedAt: null,
    confirmedAt: null,
    endedAt: null,
    endedBy: null,
    createdAt: new Date(NOW),
    updatedAt: new Date(NOW),
    listing: {
      id: LISTING_ID,
      title: 'Gol 1.0 2018',
      city: 'Boituva',
      state: 'SP',
    },
    buyer: { name: 'Bruno Comprador' },
    seller: { name: 'Vera Vendedora' },
    inspector: { name: 'Ivo Avaliador', inspectorProfile: { id: PROFILE_ID } },
    ...overrides,
  };
}

/** Perfil do avaliador com as colunas que o create lê. */
const INSPECTOR = {
  userId: 'inspector',
  basePriceCents: 15000,
  city: 'Barretos',
  state: 'SP',
  addressStreet: 'Rua das Oficinas',
  addressNumber: '123',
  addressComplement: 'Galpão 2' as string | null,
  addressNeighborhood: 'Centro',
  addressZipCode: '14780000',
};

/** Perfil anterior ao endereço obrigatório. */
const INSPECTOR_WITHOUT_ADDRESS = {
  ...INSPECTOR,
  addressStreet: null,
  addressNumber: null,
  addressComplement: null,
  addressNeighborhood: null,
  addressZipCode: null,
};

type PrismaMock = {
  $transaction: ReturnType<typeof vi.fn>;
  $queryRaw: ReturnType<typeof vi.fn>;
  inspectorProfile: {
    findFirst: ReturnType<typeof vi.fn>;
    findUnique: ReturnType<typeof vi.fn>;
  };
  appointment: {
    findFirst: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    findUniqueOrThrow: ReturnType<typeof vi.fn>;
    findUnique: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
    count: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
    updateManyAndReturn: ReturnType<typeof vi.fn>;
  };
  emailMessage: { createMany: ReturnType<typeof vi.fn> };
};

function setupPrisma(): PrismaMock {
  const prisma: PrismaMock = {
    $transaction: vi.fn(),
    $queryRaw: vi
      .fn()
      .mockResolvedValue([{ sellerId: 'seller', status: 'ACTIVE' }]),
    inspectorProfile: {
      findFirst: vi.fn().mockResolvedValue(INSPECTOR),
      findUnique: vi.fn().mockResolvedValue({ verified: true }),
    },
    appointment: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'a1' }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(loadedAppointment()),
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      updateManyAndReturn: vi.fn().mockResolvedValue([]),
    },
    emailMessage: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  // Forma com callback (transação interativa) e forma de array.
  prisma.$transaction.mockImplementation((arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (tx: PrismaMock) => Promise<unknown>)(prisma)
      : Promise.all(arg as Promise<unknown>[]),
  );
  return prisma;
}

describe('AppointmentsService.create', () => {
  let prisma: PrismaMock;
  let clock: FakeClock;
  let service: AppointmentsService;

  function build(overrides: Partial<BusinessRules> = {}) {
    service = new AppointmentsService(
      prisma as unknown as PrismaService,
      { ...rules, ...overrides },
      clock,
    );
  }

  beforeEach(() => {
    prisma = setupPrisma();
    clock = new FakeClock(NOW);
    build();
  });

  async function expectRejection(
    promise: Promise<unknown>,
    type: new (...args: never[]) => Error,
    message: string,
  ) {
    await expect(promise).rejects.toBeInstanceOf(type);
    await expect(promise).rejects.toThrow(message);
  }

  describe('fila de e-mails', () => {
    it('grava o aviso ao vendedor, com a hora do CLOCK, na mesma transação do pedido', async () => {
      await service.create('buyer', dto());

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.emailMessage.createMany).toHaveBeenCalledWith({
        data: [
          {
            kind: 'SELLER_REQUEST_PENDING',
            userId: 'seller',
            appointmentId: 'a1',
            createdAt: new Date(NOW),
            nextAttemptAt: new Date(NOW),
          },
        ],
        skipDuplicates: true,
      });
    });

    it('não grava aviso quando o pedido é recusado', async () => {
      prisma.appointment.findFirst.mockResolvedValue({ id: 'outro' });

      await expect(service.create('buyer', dto())).rejects.toThrow(
        ConflictException,
      );

      expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
    });
  });

  describe('caminho feliz', () => {
    it('cria AWAITING_SELLER com valores congelados, vendedor copiado do anúncio, fim pela duração e prazo de 24h para o vendedor', async () => {
      await service.create('buyer', dto());

      expect(prisma.appointment.create).toHaveBeenCalledWith({
        data: {
          listingId: LISTING_ID,
          buyerId: 'buyer',
          sellerId: 'seller',
          inspectorUserId: 'inspector',
          status: 'AWAITING_SELLER',
          startsAt: new Date('2030-01-03T12:00:00.000Z'),
          endsAt: new Date('2030-01-03T13:00:00.000Z'),
          expiresAt: new Date('2030-01-02T12:00:00.000Z'),
          priceCents: 15000,
          platformFeeBps: 1000,
          platformFeeCents: 1500,
          inspectorPayoutCents: 13500,
          meetingAddress:
            'Rua das Oficinas, 123, Galpão 2, Centro, Barretos - SP, CEP 14780-000',
          meetingNeighborhood: 'Centro',
          meetingCity: 'Barretos',
          meetingState: 'SP',
          createdAt: new Date(NOW),
        },
        select: { id: true },
      });
    });

    it('copia o endereço sem o complemento quando o perfil não tem um', async () => {
      prisma.inspectorProfile.findFirst.mockResolvedValue({
        ...INSPECTOR,
        addressComplement: null,
      });

      await service.create('buyer', dto());

      expect(
        prisma.appointment.create.mock.calls[0][0].data.meetingAddress,
      ).toBe('Rua das Oficinas, 123, Centro, Barretos - SP, CEP 14780-000');
    });

    it('usa a duração configurada para calcular endsAt', async () => {
      build({ appointmentDurationMinutes: 90 });

      await service.create('buyer', dto());

      expect(prisma.appointment.create.mock.calls[0][0].data.endsAt).toEqual(
        new Date('2030-01-03T13:30:00.000Z'),
      );
    });

    it('trava o anúncio com SELECT ... FOR SHARE dentro da transação', async () => {
      await service.create('buyer', dto());

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      const [strings, ...values] = prisma.$queryRaw.mock.calls[0] as [
        TemplateStringsArray,
        ...unknown[],
      ];
      expect(strings.join('?')).toMatch(
        /FROM "Listing" WHERE "id" = \?\s+FOR SHARE/,
      );
      expect(values).toEqual([LISTING_ID]);
    });

    it('procura o avaliador só entre os verificados', async () => {
      await service.create('buyer', dto());

      expect(prisma.inspectorProfile.findFirst).toHaveBeenCalledWith({
        where: { id: PROFILE_ID, verified: true },
        select: {
          userId: true,
          basePriceCents: true,
          city: true,
          state: true,
          addressStreet: true,
          addressNumber: true,
          addressComplement: true,
          addressNeighborhood: true,
          addressZipCode: true,
        },
      });
    });

    it('devolve a resposta do comprador (myRole BUYER, com preço e sem comissão nem repasse)', async () => {
      const result = await service.create('buyer', dto());

      expect(result).toBeInstanceOf(BuyerAppointmentResponseDto);
      expect(result).toMatchObject({
        id: 'a1',
        myRole: 'BUYER',
        priceCents: 15000,
        status: 'REQUESTED',
      });
      expect(result).not.toHaveProperty('platformFeeCents');
      expect(result).not.toHaveProperty('inspectorPayoutCents');
      expect(result).not.toHaveProperty('buyerId');
    });

    it('aceita exatamente a antecedência mínima (24h)', async () => {
      await expect(
        service.create('buyer', dto({ startsAt: '2030-01-02T12:00:00.000Z' })),
      ).resolves.toBeInstanceOf(BuyerAppointmentResponseDto);
    });

    it('aceita exatamente o horizonte máximo (60 dias)', async () => {
      await expect(
        service.create('buyer', dto({ startsAt: '2030-03-02T12:00:00.000Z' })),
      ).resolves.toBeInstanceOf(BuyerAppointmentResponseDto);
    });
  });

  describe('erros, na ordem do desenho', () => {
    it.each(['2030-W02-4T14:00:00Z', '2030-010T14:00:00Z'])(
      '400 para startsAt que passa no ISO 8601 mas não vira uma data válida (%s), sem abrir transação',
      async (startsAt) => {
        await expectRejection(
          service.create('buyer', dto({ startsAt })),
          BadRequestException,
          'startsAt inválido: use data e hora no formato aaaa-mm-ddThh:mm:ss com fuso (Z ou ±hh:mm)',
        );
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it('400 com menos de 24h de antecedência, sem abrir transação', async () => {
      await expectRejection(
        service.create('buyer', dto({ startsAt: '2030-01-02T11:59:00.000Z' })),
        BadRequestException,
        'O agendamento precisa de pelo menos 24 horas de antecedência',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('a mensagem da antecedência usa o valor configurado (1 hora, no singular)', async () => {
      build({ appointmentMinNoticeHours: 1 });

      await expectRejection(
        service.create('buyer', dto({ startsAt: '2030-01-01T12:30:00.000Z' })),
        BadRequestException,
        'O agendamento precisa de pelo menos 1 hora de antecedência',
      );
    });

    it('400 com mais de 60 dias de antecedência', async () => {
      await expectRejection(
        service.create('buyer', dto({ startsAt: '2030-03-02T12:00:00.001Z' })),
        BadRequestException,
        'O agendamento pode ser feito com no máximo 60 dias de antecedência',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('404 quando o anúncio não existe', async () => {
      prisma.$queryRaw.mockResolvedValue([]);

      await expectRejection(
        service.create('buyer', dto()),
        NotFoundException,
        'Anúncio não encontrado',
      );
    });

    it.each(['PAUSED', 'SOLD', 'ARCHIVED'])(
      '404 quando o anúncio está %s',
      async (status) => {
        prisma.$queryRaw.mockResolvedValue([{ sellerId: 'seller', status }]);

        await expectRejection(
          service.create('buyer', dto()),
          NotFoundException,
          'Anúncio não encontrado',
        );
      },
    );

    it('403 quando o comprador é o vendedor, antes de procurar o avaliador', async () => {
      await expectRejection(
        service.create('seller', dto()),
        ForbiddenException,
        'Você não pode agendar avaliação do seu próprio anúncio',
      );
      expect(prisma.inspectorProfile.findFirst).not.toHaveBeenCalled();
    });

    it('404 quando o avaliador não existe ou não está verificado', async () => {
      prisma.inspectorProfile.findFirst.mockResolvedValue(null);

      await expectRejection(
        service.create('buyer', dto()),
        NotFoundException,
        'Avaliador não encontrado',
      );
    });

    it('403 quando o avaliador é o próprio comprador', async () => {
      prisma.inspectorProfile.findFirst.mockResolvedValue({
        userId: 'buyer',
        basePriceCents: 15000,
      });

      await expectRejection(
        service.create('buyer', dto()),
        ForbiddenException,
        'Você não pode agendar uma avaliação consigo mesmo',
      );
    });

    it('409 quando o avaliador é o vendedor (conflito de interesse)', async () => {
      prisma.inspectorProfile.findFirst.mockResolvedValue({
        userId: 'seller',
        basePriceCents: 15000,
      });

      await expectRejection(
        service.create('buyer', dto()),
        ConflictException,
        'Este avaliador não está disponível para este anúncio',
      );
    });

    it('409 quando o preço do avaliador está abaixo do mínimo', async () => {
      prisma.inspectorProfile.findFirst.mockResolvedValue({
        userId: 'inspector',
        basePriceCents: 4999,
      });

      await expectRejection(
        service.create('buyer', dto()),
        ConflictException,
        'Este avaliador está indisponível no momento',
      );
      expect(prisma.appointment.create).not.toHaveBeenCalled();
    });

    /** findFirst que responde conforme a consulta: pedido do trio (tem buyerId) ou horário. */
    function findFirstAnswers(answers: { duplicate: boolean; busy: boolean }) {
      prisma.appointment.findFirst.mockImplementation(
        ({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(
            'buyerId' in where
              ? answers.duplicate
                ? { id: 'duplicado' }
                : null
              : answers.busy
                ? { id: 'ocupado' }
                : null,
          ),
      );
    }

    it('409 INSPECTOR_ADDRESS_MISSING quando o avaliador não tem endereço, sem criar', async () => {
      prisma.inspectorProfile.findFirst.mockResolvedValue(
        INSPECTOR_WITHOUT_ADDRESS,
      );

      const promise = service.create('buyer', dto());

      await expectRejection(
        promise,
        ConflictException,
        'Este avaliador ainda não cadastrou o endereço da avaliação',
      );
      expect(await rejectionCode(promise)).toBe('INSPECTOR_ADDRESS_MISSING');
      expect(prisma.appointment.create).not.toHaveBeenCalled();
    });

    it('409 de preço abaixo do mínimo vem antes do avaliador sem endereço', async () => {
      prisma.inspectorProfile.findFirst.mockResolvedValue({
        ...INSPECTOR_WITHOUT_ADDRESS,
        basePriceCents: 4999,
      });

      await expectRejection(
        service.create('buyer', dto()),
        ConflictException,
        'Este avaliador está indisponível no momento',
      );
    });

    it('409 do avaliador sem endereço vem antes do pedido duplicado', async () => {
      prisma.inspectorProfile.findFirst.mockResolvedValue(
        INSPECTOR_WITHOUT_ADDRESS,
      );
      findFirstAnswers({ duplicate: true, busy: false });

      await expectRejection(
        service.create('buyer', dto()),
        ConflictException,
        'Este avaliador ainda não cadastrou o endereço da avaliação',
      );
    });

    it('409 quando o horário do avaliador já está ocupado (checagem branda)', async () => {
      findFirstAnswers({ duplicate: false, busy: true });

      await expectRejection(
        service.create('buyer', dto()),
        ConflictException,
        'O avaliador não está disponível nesse horário',
      );
      expect(prisma.appointment.create).not.toHaveBeenCalled();
    });

    it('a checagem branda considera ACCEPTED e PAID sempre ocupados e AWAITING_PAYMENT só se ainda não venceu', async () => {
      await service.create('buyer', dto());

      expect(prisma.appointment.findFirst).toHaveBeenCalledWith({
        where: {
          inspectorUserId: 'inspector',
          startsAt: { lt: new Date('2030-01-03T13:00:00.000Z') },
          endsAt: { gt: new Date('2030-01-03T12:00:00.000Z') },
          OR: [
            { status: { in: ['ACCEPTED', 'PAID'] } },
            {
              status: { in: ['AWAITING_PAYMENT'] },
              expiresAt: { gt: new Date(NOW) },
            },
          ],
        },
        select: { id: true },
      });
    });

    it('procura pedido em andamento do mesmo trio nos estados do índice parcial', async () => {
      await service.create('buyer', dto());

      expect(prisma.appointment.findFirst).toHaveBeenCalledWith({
        where: {
          buyerId: 'buyer',
          listingId: LISTING_ID,
          inspectorUserId: 'inspector',
          status: {
            in: [
              'AWAITING_SELLER',
              'REQUESTED',
              'ACCEPTED',
              'AWAITING_PAYMENT',
              'PAID',
              'REPORT_SUBMITTED',
              'DISPUTED',
            ],
          },
        },
        select: { id: true },
      });
    });

    it('409 de pedido duplicado vem antes do horário ocupado (não revela a agenda do avaliador)', async () => {
      findFirstAnswers({ duplicate: true, busy: true });

      await expectRejection(
        service.create('buyer', dto()),
        ConflictException,
        'Você já tem um agendamento em andamento para este anúncio com este avaliador',
      );
      const queries = prisma.appointment.findFirst.mock.calls.map(([args]) =>
        'buyerId' in (args as { where: object }).where
          ? 'duplicado'
          : 'horário',
      );
      expect(queries).toEqual(['duplicado']);
      expect(prisma.appointment.create).not.toHaveBeenCalled();
    });

    it('409 quando já existe pedido em andamento do mesmo trio (P2002 do índice parcial)', async () => {
      prisma.appointment.create.mockRejectedValue(
        partialUniqueViolation('Appointment_open_triplet_key'),
      );

      await expectRejection(
        service.create('buyer', dto()),
        ConflictException,
        'Você já tem um agendamento em andamento para este anúncio com este avaliador',
      );
    });

    it('repassa sem alteração um P2002 de outro índice', async () => {
      const other = partialUniqueViolation('Outro_indice');
      prisma.appointment.create.mockRejectedValue(other);

      await expect(service.create('buyer', dto())).rejects.toBe(other);
    });
  });

  describe('limite de pedidos por conta', () => {
    const DAY = 24 * 3_600_000;
    const LIMIT_MESSAGE =
      'Você já fez 10 pedidos de avaliação nas últimas 24 horas. Tente de novo mais tarde.';

    /** Instantes `ms` antes de NOW. */
    const before = (ms: number) => new Date(Date.parse(NOW) - ms);

    /** count que aplica o filtro de createdAt sobre os pedidos gravados. */
    function storedRequests(createdAt: Date[]) {
      prisma.appointment.count.mockImplementation(
        ({ where }: { where: { createdAt?: { gt?: Date; gte?: Date } } }) =>
          Promise.resolve(
            createdAt.filter(
              (at) =>
                (!where.createdAt?.gt || at > where.createdAt.gt) &&
                (!where.createdAt?.gte || at >= where.createdAt.gte),
            ).length,
          ),
      );
    }

    const recent = (n: number) =>
      Array.from({ length: n }, () => before(60_000));

    it('aceita o décimo pedido (9 nas últimas 24 horas)', async () => {
      storedRequests(recent(9));

      await expect(service.create('buyer', dto())).resolves.toBeInstanceOf(
        BuyerAppointmentResponseDto,
      );
    });

    it.each([10, 25])(
      'com %i pedidos nas últimas 24 horas lança 429 APPOINTMENT_DAILY_LIMIT, sem criar nem avisar',
      async (n) => {
        storedRequests(recent(n));

        const promise = service.create('buyer', dto());

        await expectRejection(promise, HttpException, LIMIT_MESSAGE);
        await expect(promise).rejects.toMatchObject({ status: 429 });
        expect(await rejectionCode(promise)).toBe('APPOINTMENT_DAILY_LIMIT');
        expect(prisma.appointment.create).not.toHaveBeenCalled();
        expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
      },
    );

    it('conta os pedidos da conta como compradora, em qualquer estado, nas últimas 24 horas do CLOCK', async () => {
      await service.create('buyer', dto());

      expect(prisma.appointment.count).toHaveBeenCalledWith({
        where: { buyerId: 'buyer', createdAt: { gt: before(DAY) } },
      });
    });

    it('aceita quando o décimo mais antigo completa exatamente 24 horas', async () => {
      storedRequests([...recent(9), before(DAY)]);

      await expect(service.create('buyer', dto())).resolves.toBeInstanceOf(
        BuyerAppointmentResponseDto,
      );
    });

    it('recusa 1 ms antes de o décimo mais antigo completar 24 horas', async () => {
      storedRequests([...recent(9), before(DAY - 1)]);

      await expectRejection(
        service.create('buyer', dto()),
        HttpException,
        LIMIT_MESSAGE,
      );
    });

    it('trava a linha do comprador com FOR NO KEY UPDATE antes de contar, tudo pelo tx', async () => {
      const tx = setupPrisma();
      prisma.$transaction.mockImplementation(
        (fn: (client: PrismaMock) => Promise<unknown>) => fn(tx),
      );

      await service.create('buyer', dto());

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(prisma.appointment.count).not.toHaveBeenCalled();
      expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
      const [strings, ...values] = tx.$queryRaw.mock.calls[1] as [
        TemplateStringsArray,
        ...unknown[],
      ];
      expect(strings.join('?')).toMatch(
        /FROM "User" WHERE "id" = \? FOR NO KEY UPDATE/,
      );
      expect(values).toEqual(['buyer']);
      expect(tx.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
        tx.appointment.count.mock.invocationCallOrder[0],
      );
      expect(tx.appointment.count.mock.invocationCallOrder[0]).toBeLessThan(
        tx.appointment.create.mock.invocationCallOrder[0],
      );
    });

    it.each<[string, new () => Error, string, () => void]>([
      [
        '404 do anúncio',
        NotFoundException,
        'Anúncio não encontrado',
        () => prisma.$queryRaw.mockResolvedValue([]),
      ],
      [
        '403 do próprio anúncio',
        ForbiddenException,
        'Você não pode agendar avaliação do seu próprio anúncio',
        () =>
          prisma.$queryRaw.mockResolvedValue([
            { sellerId: 'buyer', status: 'ACTIVE' },
          ]),
      ],
      [
        '404 do avaliador',
        NotFoundException,
        'Avaliador não encontrado',
        () => prisma.inspectorProfile.findFirst.mockResolvedValue(null),
      ],
      [
        '403 de avaliar consigo mesmo',
        ForbiddenException,
        'Você não pode agendar uma avaliação consigo mesmo',
        () =>
          prisma.inspectorProfile.findFirst.mockResolvedValue({
            ...INSPECTOR,
            userId: 'buyer',
          }),
      ],
      [
        '409 do avaliador vendedor',
        ConflictException,
        'Este avaliador não está disponível para este anúncio',
        () =>
          prisma.inspectorProfile.findFirst.mockResolvedValue({
            ...INSPECTOR,
            userId: 'seller',
          }),
      ],
      [
        '409 do preço',
        ConflictException,
        'Este avaliador está indisponível no momento',
        () =>
          prisma.inspectorProfile.findFirst.mockResolvedValue({
            ...INSPECTOR,
            basePriceCents: 4999,
          }),
      ],
      [
        '409 do endereço',
        ConflictException,
        'Este avaliador ainda não cadastrou o endereço da avaliação',
        () =>
          prisma.inspectorProfile.findFirst.mockResolvedValue(
            INSPECTOR_WITHOUT_ADDRESS,
          ),
      ],
      [
        '409 do duplicado',
        ConflictException,
        'Você já tem um agendamento em andamento para este anúncio com este avaliador',
        () =>
          prisma.appointment.findFirst.mockResolvedValue({ id: 'duplicado' }),
      ],
      [
        '409 do horário',
        ConflictException,
        'O avaliador não está disponível nesse horário',
        () =>
          prisma.appointment.findFirst.mockImplementation(
            ({ where }: { where: Record<string, unknown> }) =>
              Promise.resolve('buyerId' in where ? null : { id: 'ocupado' }),
          ),
      ],
    ])('o %s vem antes do 429', async (_case, type, message, arrange) => {
      storedRequests(recent(10));
      arrange();

      await expectRejection(service.create('buyer', dto()), type, message);
    });
  });
});

describe('AppointmentsService.list e findOne', () => {
  let prisma: PrismaMock;
  let service: AppointmentsService;

  function query(params: Partial<ListAppointmentsQueryDto> = {}) {
    return Object.assign(new ListAppointmentsQueryDto(), params);
  }

  function findManyArgs() {
    return prisma.appointment.findMany.mock.calls[0][0] as Record<
      string,
      unknown
    >;
  }

  beforeEach(() => {
    prisma = setupPrisma();
    service = new AppointmentsService(
      prisma as unknown as PrismaService,
      rules,
      new FakeClock(NOW),
    );
  });

  describe('list', () => {
    it('sem "as", filtra os agendamentos em que o usuário é comprador, vendedor ou avaliador', async () => {
      await service.list('u1', query());

      expect(findManyArgs().where).toEqual({
        OR: [{ buyerId: 'u1' }, { sellerId: 'u1' }, { inspectorUserId: 'u1' }],
      });
    });

    it.each([
      ['BUYER', { buyerId: 'u1' }],
      ['SELLER', { sellerId: 'u1' }],
      ['INSPECTOR', { inspectorUserId: 'u1' }],
    ] as const)('com as=%s, filtra só por esse papel', async (as, where) => {
      await service.list('u1', query({ as }));

      expect(findManyArgs().where).toEqual(where);
    });

    it('combina o filtro de status com o do usuário', async () => {
      await service.list('u1', query({ as: 'BUYER', status: 'ACCEPTED' }));

      expect(findManyArgs().where).toEqual({
        buyerId: 'u1',
        status: 'ACCEPTED',
      });
    });

    it('pagina com skip/take e ordena de forma estável (createdAt desc, id desc)', async () => {
      await service.list('u1', query({ page: 3, limit: 10 }));

      expect(findManyArgs()).toMatchObject({
        skip: 20,
        take: 10,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
    });

    it('conta com o mesmo where, no mesmo $transaction', async () => {
      await service.list('u1', query({ status: 'REQUESTED' }));

      expect(prisma.appointment.count).toHaveBeenCalledWith({
        where: findManyArgs().where,
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('cada item sai no formato do papel do usuário naquele agendamento', async () => {
      prisma.appointment.findMany.mockResolvedValue([
        loadedAppointment({ id: 'a1', buyerId: 'u1' }),
        loadedAppointment({ id: 'a2', sellerId: 'u1' }),
        loadedAppointment({ id: 'a3', inspectorUserId: 'u1' }),
      ]);
      prisma.appointment.count.mockResolvedValue(3);

      const result = await service.list('u1', query({ page: 1, limit: 20 }));

      expect(result.items[0]).toBeInstanceOf(BuyerAppointmentResponseDto);
      expect(result.items[1]).toBeInstanceOf(SellerAppointmentResponseDto);
      expect(result.items[2]).toBeInstanceOf(InspectorAppointmentResponseDto);
      expect(result).toMatchObject({ total: 3, page: 1, limit: 20 });
    });

    const FROM = '2030-03-11T00:00:00-03:00';
    const BEFORE = '2030-03-12T00:00:00-03:00';
    const PARTICIPANT_OR = [
      { buyerId: 'u1' },
      { sellerId: 'u1' },
      { inspectorUserId: 'u1' },
    ];

    it('com startsFrom, filtra startsAt a partir do instante, inclusive', async () => {
      await service.list('u1', Object.assign(query(), { startsFrom: FROM }));

      expect(findManyArgs().where).toEqual({
        OR: PARTICIPANT_OR,
        startsAt: { gte: new Date('2030-03-11T03:00:00.000Z') },
      });
    });

    it('com startsBefore, filtra startsAt antes do instante, exclusive', async () => {
      await service.list(
        'u1',
        Object.assign(query(), { startsBefore: BEFORE }),
      );

      expect(findManyArgs().where).toEqual({
        OR: PARTICIPANT_OR,
        startsAt: { lt: new Date('2030-03-12T03:00:00.000Z') },
      });
    });

    it('combina o período com as e status, no findMany e no count', async () => {
      await service.list(
        'u1',
        Object.assign(query({ as: 'INSPECTOR', status: 'ACCEPTED' }), {
          startsFrom: FROM,
          startsBefore: BEFORE,
        }),
      );

      const where = {
        inspectorUserId: 'u1',
        status: 'ACCEPTED',
        startsAt: {
          gte: new Date('2030-03-11T03:00:00.000Z'),
          lt: new Date('2030-03-12T03:00:00.000Z'),
        },
      };
      expect(findManyArgs().where).toEqual(where);
      expect(prisma.appointment.count).toHaveBeenCalledWith({ where });
    });

    it('com sort=STARTS_AT_ASC, ordena por startsAt e desempata pelo id, sem mudar a paginação', async () => {
      await service.list(
        'u1',
        Object.assign(query({ page: 3, limit: 10 }), { sort: 'STARTS_AT_ASC' }),
      );

      expect(findManyArgs()).toMatchObject({
        skip: 20,
        take: 10,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      });
    });

    it.each([
      ['iguais', FROM, FROM],
      [
        'o mesmo instante em fusos diferentes',
        FROM,
        '2030-03-11T03:00:00.000Z',
      ],
      ['invertidos', BEFORE, FROM],
      [
        'invertidos no instante, mas não no texto',
        '2030-03-11T10:00:00-03:00',
        '2030-03-11T12:00:00Z',
      ],
    ])(
      '400 sem consultar o banco quando startsFrom e startsBefore são %s',
      async (_case, startsFrom, startsBefore) => {
        const result = await attempt(() =>
          service.list(
            'u1',
            Object.assign(query(), { startsFrom, startsBefore }),
          ),
        );

        const error = result.ok ? null : result.error;
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({
          message: ['startsFrom precisa ser anterior a startsBefore'],
        });
        expect(prisma.appointment.findMany).not.toHaveBeenCalled();
        expect(prisma.appointment.count).not.toHaveBeenCalled();
      },
    );

    it('compara por instante: aceita um período cujo texto parece invertido', async () => {
      await service.list(
        'u1',
        Object.assign(query(), {
          startsFrom: '2030-03-11T12:00:00Z',
          startsBefore: '2030-03-11T10:00:00-03:00',
        }),
      );

      expect(findManyArgs().where).toMatchObject({
        startsAt: {
          gte: new Date('2030-03-11T12:00:00.000Z'),
          lt: new Date('2030-03-11T13:00:00.000Z'),
        },
      });
    });
  });

  describe('findOne', () => {
    it('404 quando o agendamento não existe', async () => {
      prisma.appointment.findUnique.mockResolvedValue(null);

      const promise = service.findOne('a1', 'u1');

      await expect(promise).rejects.toBeInstanceOf(NotFoundException);
      await expect(promise).rejects.toThrow('Agendamento não encontrado');
    });

    it('404, com a mesma mensagem, quando o usuário não participa (não revela que existe)', async () => {
      prisma.appointment.findUnique.mockResolvedValue(loadedAppointment());

      const promise = service.findOne('a1', 'intruso');

      await expect(promise).rejects.toBeInstanceOf(NotFoundException);
      await expect(promise).rejects.toThrow('Agendamento não encontrado');
    });

    it.each([
      ['buyer', BuyerAppointmentResponseDto],
      ['seller', SellerAppointmentResponseDto],
      ['inspector', InspectorAppointmentResponseDto],
    ] as const)(
      'o usuário %s recebe o DTO do seu papel',
      async (userId, type) => {
        prisma.appointment.findUnique.mockResolvedValue(loadedAppointment());

        await expect(service.findOne('a1', userId)).resolves.toBeInstanceOf(
          type,
        );
      },
    );
  });
});

describe('AppointmentsService: ações (accept, decline, cancel)', () => {
  let prisma: PrismaMock;
  let clock: FakeClock;
  let service: AppointmentsService;

  const EXPIRES = new Date('2030-01-02T12:00:00.000Z');

  /** O que o prepare() lê do agendamento. */
  function snapshot(status: string, overrides: Record<string, unknown> = {}) {
    return {
      id: 'a1',
      buyerId: 'buyer',
      sellerId: 'seller',
      inspectorUserId: 'inspector',
      status,
      startsAt: new Date('2030-01-03T12:00:00.000Z'),
      expiresAt: EXPIRES,
      ...overrides,
    };
  }

  function mainWrite() {
    // A última chamada de updateMany é a gravação da transição.
    const calls = prisma.appointment.updateMany.mock.calls;
    return calls[calls.length - 1][0] as { where: unknown; data: unknown };
  }

  beforeEach(() => {
    prisma = setupPrisma();
    clock = new FakeClock(NOW);
    service = new AppointmentsService(
      prisma as unknown as PrismaService,
      rules,
      clock,
    );
  });

  /** O que se lê de cada agendamento encerrado, para decidir quem avisar. */
  const ENDED_SELECT = {
    id: true,
    buyerId: true,
    sellerId: true,
    inspectorUserId: true,
    sellerAcceptedAt: true,
    acceptedAt: true,
  };

  /** A linha que o updateManyAndReturn devolve. */
  const endedRow = (overrides: Record<string, unknown> = {}) => ({
    id: 'a1',
    buyerId: 'buyer',
    sellerId: 'seller',
    inspectorUserId: 'inspector',
    sellerAcceptedAt: null,
    acceptedAt: null,
    ...overrides,
  });

  /**
   * Cliente de transação separado do PrismaService; `committed` só fica true
   * quando o callback termina sem lançar.
   */
  function expiryTransaction() {
    const tx = setupPrisma();
    let done = false;
    prisma.$transaction.mockImplementation(
      async (fn: (client: PrismaMock) => Promise<unknown>) => {
        const result = await fn(tx);
        done = true;
        return result;
      },
    );
    return { tx, committed: () => done };
  }

  /** [kind, destinatário] de tudo o que foi posto na fila por este cliente. */
  const queued = (client: PrismaMock) =>
    client.emailMessage.createMany.mock.calls.flatMap(([args]) =>
      (args as { data: { kind: string; userId: string }[] }).data.map(
        ({ kind, userId }) => [kind, userId],
      ),
    );

  const call = {
    accept: (s: AppointmentsService, user: string) => s.accept('a1', user),
    decline: (s: AppointmentsService, user: string) => s.decline('a1', user),
    cancel: (s: AppointmentsService, user: string) => s.cancel('a1', user),
  };

  // [ação, quem pode, estado válido]
  const valid = [
    ['accept', 'inspector', 'REQUESTED'],
    ['decline', 'inspector', 'REQUESTED'],
    ['cancel', 'buyer', 'AWAITING_PAYMENT'],
  ] as const;

  describe('code dos erros das ações', () => {
    it('agendamento inexistente: APPOINTMENT_NOT_FOUND', async () => {
      prisma.appointment.findUnique.mockResolvedValue(null);

      expect(await rejectionCode(call.accept(service, 'inspector'))).toBe(
        'APPOINTMENT_NOT_FOUND',
      );
    });

    it('estado errado: INVALID_STATE', async () => {
      prisma.appointment.findUnique.mockResolvedValue(
        snapshot('CANCELLED', { expiresAt: null }),
      );

      expect(await rejectionCode(call.accept(service, 'inspector'))).toBe(
        'INVALID_STATE',
      );
    });

    it('prazo vencido: APPOINTMENT_EXPIRED, diferente do estado errado', async () => {
      prisma.appointment.findUnique.mockResolvedValue(snapshot('REQUESTED'));
      clock.set('2030-01-02T12:00:00.000Z');

      expect(await rejectionCode(call.accept(service, 'inspector'))).toBe(
        'APPOINTMENT_EXPIRED',
      );
    });

    it('estado mudou antes da gravação: STATE_CHANGED', async () => {
      prisma.appointment.findUnique.mockResolvedValue(snapshot('REQUESTED'));
      prisma.appointment.updateMany.mockResolvedValue({ count: 0 });

      expect(await rejectionCode(call.decline(service, 'inspector'))).toBe(
        'STATE_CHANGED',
      );
    });

    it('papel sem permissão: FORBIDDEN', async () => {
      prisma.appointment.findUnique.mockResolvedValue(snapshot('REQUESTED'));

      expect(await rejectionCode(call.accept(service, 'buyer'))).toBe(
        'FORBIDDEN',
      );
    });
  });

  describe('checagens comuns, na ordem do desenho', () => {
    it.each(valid)(
      '%s: 404 quando o agendamento não existe',
      async (action, user) => {
        prisma.appointment.findUnique.mockResolvedValue(null);

        const promise = call[action](service, user);

        await expect(promise).rejects.toBeInstanceOf(NotFoundException);
        await expect(promise).rejects.toThrow('Agendamento não encontrado');
      },
    );

    it.each(valid)(
      '%s: 404 (mesma mensagem) para quem não participa',
      async (action, _user, status) => {
        prisma.appointment.findUnique.mockResolvedValue(snapshot(status));

        const promise = call[action](service, 'intruso');

        await expect(promise).rejects.toBeInstanceOf(NotFoundException);
        await expect(promise).rejects.toThrow('Agendamento não encontrado');
        expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['accept', 'buyer', 'Você não pode aceitar este agendamento'],
      ['accept', 'seller', 'Você não pode aceitar este agendamento'],
      ['decline', 'seller', 'Você não pode recusar este agendamento'],
    ] as const)('%s por %s: 403', async (action, user, message) => {
      prisma.appointment.findUnique.mockResolvedValue(snapshot('REQUESTED'));

      const promise = call[action](service, user);

      await expect(promise).rejects.toBeInstanceOf(ForbiddenException);
      await expect(promise).rejects.toThrow(message);
      expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
    });

    it('papel sem permissão recebe 403 mesmo em estado errado (403 vem antes do 409)', async () => {
      prisma.appointment.findUnique.mockResolvedValue(snapshot('CANCELLED'));

      const promise = call.accept(service, 'buyer');

      await expect(promise).rejects.toBeInstanceOf(ForbiddenException);
      await expect(promise).rejects.toThrow(
        'Você não pode aceitar este agendamento',
      );
    });

    it.each([
      ['accept', 'inspector', 'ACCEPTED'],
      ['decline', 'inspector', 'CANCELLED'],
      ['cancel', 'buyer', 'PAID'],
      ['cancel', 'seller', 'EXPIRED'],
    ] as const)(
      '%s por %s em %s: 409 estado errado',
      async (action, user, status) => {
        prisma.appointment.findUnique.mockResolvedValue(
          snapshot(status, { expiresAt: null }),
        );

        const promise = call[action](service, user);

        await expect(promise).rejects.toBeInstanceOf(ConflictException);
        await expect(promise).rejects.toThrow(
          'Ação não permitida no estado atual',
        );
        expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
      },
    );

    it.each(valid)(
      '%s com prazo vencido: grava EXPIRED numa transação própria, confirmada antes do 409',
      async (action, user, status) => {
        prisma.appointment.findUnique.mockResolvedValue(snapshot(status));
        clock.set('2030-01-02T12:00:00.000Z'); // exatamente no prazo: já venceu
        const { tx, committed } = expiryTransaction();

        const promise = call[action](service, user);

        await expect(promise).rejects.toBeInstanceOf(ConflictException);
        await expect(promise).rejects.toThrow('O prazo para esta ação expirou');
        expect(committed()).toBe(true);
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(tx.appointment.updateManyAndReturn).toHaveBeenCalledTimes(1);
        expect(tx.appointment.updateManyAndReturn).toHaveBeenCalledWith({
          where: {
            id: 'a1',
            status,
            expiresAt: { lte: new Date('2030-01-02T12:00:00.000Z') },
          },
          data: {
            status: 'EXPIRED',
            endedBy: 'SYSTEM',
            endedAt: new Date('2030-01-02T12:00:00.000Z'),
          },
          select: ENDED_SELECT,
        });
        expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
        expect(prisma.appointment.updateManyAndReturn).not.toHaveBeenCalled();
      },
    );

    it.each(valid)(
      '%s: 409 quando outra requisição mudou o estado (updateMany com count 0)',
      async (action, user, status) => {
        prisma.appointment.findUnique.mockResolvedValue(snapshot(status));
        prisma.appointment.updateMany.mockResolvedValue({ count: 0 });

        const promise = call[action](service, user);

        await expect(promise).rejects.toBeInstanceOf(ConflictException);
        await expect(promise).rejects.toThrow(
          'O agendamento mudou de estado; recarregue e tente novamente',
        );
      },
    );

    it.each(valid)(
      '%s grava filtrando o estado lido e o prazo ainda não vencido',
      async (action, user, status) => {
        prisma.appointment.findUnique.mockResolvedValue(snapshot(status));

        await call[action](service, user);

        expect(mainWrite().where).toEqual({
          id: 'a1',
          status,
          expiresAt: { gt: new Date(NOW) },
        });
      },
    );

    it('cancel em ACCEPTED com o antigo prazo vencido cancela, sem gravar EXPIRED', async () => {
      prisma.appointment.findUnique.mockResolvedValue(snapshot('ACCEPTED'));
      clock.set('2030-01-03T12:00:00.000Z'); // um dia depois do prazo antigo

      const result: unknown = await call.cancel(service, 'buyer').then(
        (response: unknown) => response,
        (error: unknown) => error,
      );

      expect(result).toBeInstanceOf(BuyerAppointmentResponseDto);
      expect(prisma.appointment.updateMany).toHaveBeenCalledTimes(1);
      expect(mainWrite().data).toMatchObject({
        status: 'CANCELLED',
        endedBy: 'BUYER',
      });
    });

    it('cancel em ACCEPTED grava filtrando só o estado lido, sem prazo', async () => {
      prisma.appointment.findUnique.mockResolvedValue(
        snapshot('ACCEPTED', { expiresAt: null }),
      );

      await call.cancel(service, 'buyer');

      expect(mainWrite().where).toEqual({ id: 'a1', status: 'ACCEPTED' });
    });
  });

  describe('accept', () => {
    beforeEach(() => {
      prisma.appointment.findUnique.mockResolvedValue(snapshot('REQUESTED'));
    });

    it('vai a ACCEPTED com acceptedAt e sem prazo (expiresAt null)', async () => {
      await service.accept('a1', 'inspector');

      expect(mainWrite().data).toEqual({
        status: 'ACCEPTED',
        acceptedAt: new Date(NOW),
        expiresAt: null,
      });
    });

    it('409 quando o perfil do avaliador não está mais verificado, sem gravar o aceite', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue({ verified: false });

      const promise = service.accept('a1', 'inspector');

      await expect(promise).rejects.toBeInstanceOf(ConflictException);
      await expect(promise).rejects.toThrow(
        'Seu perfil de avaliador precisa estar verificado para aceitar',
      );
      expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
    });

    it('na mesma transação, expira antes os AWAITING_PAYMENT vencidos do mesmo avaliador (nunca ACCEPTED nem PAID)', async () => {
      await service.accept('a1', 'inspector');

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.appointment.updateMany).toHaveBeenCalledTimes(2);
      expect(prisma.appointment.updateMany.mock.calls[0][0]).toEqual({
        where: {
          inspectorUserId: 'inspector',
          status: { in: ['AWAITING_PAYMENT'] },
          expiresAt: { lte: new Date(NOW) },
        },
        data: { status: 'EXPIRED', endedBy: 'SYSTEM', endedAt: new Date(NOW) },
      });
    });

    it('409 INSPECTOR_NOT_VERIFIED quando o perfil do avaliador não existe, sem gravar o aceite', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue(null);

      const promise = service.accept('a1', 'inspector');

      await expect(promise).rejects.toBeInstanceOf(ConflictException);
      await expect(promise).rejects.toThrow(
        'Seu perfil de avaliador precisa estar verificado para aceitar',
      );
      expect(await rejectionCode(service.accept('a1', 'inspector'))).toBe(
        'INSPECTOR_NOT_VERIFIED',
      );
      expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
    });

    it('trava o perfil do avaliador com SELECT ... FOR NO KEY UPDATE na transação, antes do verified, de expirar e de gravar', async () => {
      // Sem o lock, dois aceites sobrepostos do mesmo avaliador gravam ao mesmo
      // tempo e cada um espera o outro na exclusion constraint (deadlock 40P01).
      // Desvio do padrão do CLAUDE.md (o mock da transação chama o callback com
      // o próprio mock): aqui o que se testa é justamente qual cliente roda o
      // lock. Com o mesmo objeto, trocar tx.$queryRaw por this.prisma.$queryRaw
      // passaria, e fora da transação o lock seria solto na hora.
      const tx = setupPrisma();
      tx.$queryRaw.mockResolvedValue([]);
      prisma.$transaction.mockImplementation(
        (fn: (client: PrismaMock) => Promise<unknown>) => fn(tx),
      );

      await service.accept('a1', 'inspector');

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      const [strings, ...values] = tx.$queryRaw.mock.calls[0] as [
        TemplateStringsArray,
        ...unknown[],
      ];
      expect(strings.join('?')).toMatch(
        /FROM "InspectorProfile" WHERE "userId" = \?\s+FOR NO KEY UPDATE\s*$/,
      );
      expect(values).toEqual(['inspector']);
      expect(tx.inspectorProfile.findUnique).toHaveBeenCalledTimes(1);
      expect(tx.appointment.updateMany).toHaveBeenCalledTimes(2);
      const [lockOrder] = tx.$queryRaw.mock.invocationCallOrder;
      const [verifiedOrder] =
        tx.inspectorProfile.findUnique.mock.invocationCallOrder;
      const [expireOrder, writeOrder] =
        tx.appointment.updateMany.mock.invocationCallOrder;
      expect(lockOrder).toBeLessThan(verifiedOrder);
      expect(lockOrder).toBeLessThan(expireOrder);
      expect(lockOrder).toBeLessThan(writeOrder);
    });

    it('deixa a violação da exclusion constraint (23P01) subir para o filtro global', async () => {
      const violation = exclusionViolationFromModelQuery();
      prisma.appointment.updateMany
        .mockResolvedValueOnce({ count: 0 }) // expiração dos vencidos
        .mockRejectedValueOnce(violation); // gravação do aceite

      await expect(service.accept('a1', 'inspector')).rejects.toBe(violation);
    });

    it('devolve a resposta do avaliador', async () => {
      prisma.appointment.findUniqueOrThrow.mockResolvedValue(
        loadedAppointment({ status: 'ACCEPTED' }),
      );

      await expect(service.accept('a1', 'inspector')).resolves.toBeInstanceOf(
        InspectorAppointmentResponseDto,
      );
    });
  });

  describe('decline e cancel', () => {
    it('decline vai a DECLINED com endedBy INSPECTOR e endedAt', async () => {
      prisma.appointment.findUnique.mockResolvedValue(snapshot('REQUESTED'));

      const result = await service.decline('a1', 'inspector');

      expect(mainWrite().data).toEqual({
        status: 'DECLINED',
        endedBy: 'INSPECTOR',
        endedAt: new Date(NOW),
      });
      expect(result).toBeInstanceOf(InspectorAppointmentResponseDto);
    });

    it.each([
      ['buyer', 'BUYER', BuyerAppointmentResponseDto],
      ['seller', 'SELLER', SellerAppointmentResponseDto],
      ['inspector', 'INSPECTOR', InspectorAppointmentResponseDto],
    ] as const)(
      'cancel por %s grava endedBy %s e devolve o DTO do papel',
      async (user, actor, type) => {
        prisma.appointment.findUnique.mockResolvedValue(snapshot('REQUESTED'));

        const result = await service.cancel('a1', user);

        expect(mainWrite().data).toEqual({
          status: 'CANCELLED',
          endedBy: actor,
          endedAt: new Date(NOW),
        });
        expect(result).toBeInstanceOf(type);
      },
    );

    it('decline grava numa transação só, sem travar o perfil do avaliador', async () => {
      prisma.appointment.findUnique.mockResolvedValue(snapshot('REQUESTED'));

      await service.decline('a1', 'inspector');

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('cancel grava numa transação só, sem travar o perfil do avaliador', async () => {
      prisma.appointment.findUnique.mockResolvedValue(snapshot('REQUESTED'));

      await service.cancel('a1', 'buyer');

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(prisma.appointment.updateMany).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['buyer', 'BUYER'],
      ['inspector', 'INSPECTOR'],
    ] as const)(
      'cancel por %s em AWAITING_SELLER grava CANCELLED com endedBy %s',
      async (user, actor) => {
        prisma.appointment.findUnique.mockResolvedValue(
          snapshot('AWAITING_SELLER'),
        );

        await expect(service.cancel('a1', user)).resolves.toBeDefined();
        expect(lastWrite()).toEqual({
          where: {
            id: 'a1',
            status: 'AWAITING_SELLER',
            expiresAt: { gt: new Date(NOW) },
          },
          data: { status: 'CANCELLED', endedBy: actor, endedAt: new Date(NOW) },
        });
      },
    );

    it('o vendedor não cancela em AWAITING_SELLER: 409 INVALID_STATE (ele sai pela recusa)', async () => {
      prisma.appointment.findUnique.mockResolvedValue(
        snapshot('AWAITING_SELLER'),
      );

      expect(await rejectionCode(service.cancel('a1', 'seller'))).toBe(
        'INVALID_STATE',
      );
      expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
    });

    it.each(['accept', 'decline'] as const)(
      'o avaliador não pode %s em AWAITING_SELLER: 409 INVALID_STATE',
      async (action) => {
        prisma.appointment.findUnique.mockResolvedValue(
          snapshot('AWAITING_SELLER'),
        );

        expect(await rejectionCode(call[action](service, 'inspector'))).toBe(
          'INVALID_STATE',
        );
        expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
      },
    );
  });

  it('as ações leem o startsAt do agendamento (base do prazo da etapa seguinte)', async () => {
    prisma.appointment.findUnique.mockResolvedValue(snapshot('REQUESTED'));

    await service.decline('a1', 'inspector');

    expect(prisma.appointment.findUnique).toHaveBeenCalledWith({
      where: { id: 'a1' },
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
  });

  /** A última gravação (updateMany), ou undefined se não houve nenhuma. */
  function lastWrite(): unknown {
    return prisma.appointment.updateMany.mock.calls.at(-1)?.[0];
  }

  /** O resultado do attempt resumido: a exceção HTTP (tipo, status e corpo) ou o que foi lançado. */
  function outcomeOf(result: Attempt<unknown>): unknown {
    if (result.ok) return { ok: true };
    const { error } = result;
    return error instanceof HttpException
      ? {
          type: error.constructor.name,
          status: error.getStatus(),
          body: error.getResponse(),
        }
      : { thrown: String(error) };
  }

  describe('aprovação e recusa do vendedor (seller-accept, seller-decline)', () => {
    // Os métodos são chamados pelo attempt, que devolve o resultado ou o erro como valor.
    const sellerCall = {
      acceptAsSeller: (s: AppointmentsService, user: string) =>
        s.acceptAsSeller('a1', user),
      declineAsSeller: (s: AppointmentsService, user: string) =>
        s.declineAsSeller('a1', user),
    };
    const ACTIONS = Object.keys(sellerCall) as (keyof typeof sellerCall)[];

    beforeEach(() => {
      prisma.appointment.findUnique.mockResolvedValue(
        snapshot('AWAITING_SELLER'),
      );
    });

    it('a aprovação vai a REQUESTED com sellerAcceptedAt = agora e prazo do avaliador de 24h a partir da aprovação', async () => {
      await attempt(() => sellerCall.acceptAsSeller(service, 'seller'));

      expect((lastWrite() as { data?: unknown } | undefined)?.data).toEqual({
        status: 'REQUESTED',
        sellerAcceptedAt: new Date(NOW),
        expiresAt: new Date('2030-01-02T12:00:00.000Z'),
      });
    });

    it('na aprovação, o prazo do avaliador nunca passa do início da avaliação', async () => {
      const startsAt = new Date('2030-01-01T20:00:00.000Z');
      prisma.appointment.findUnique.mockResolvedValue(
        snapshot('AWAITING_SELLER', { startsAt, expiresAt: startsAt }),
      );

      await attempt(() => sellerCall.acceptAsSeller(service, 'seller'));

      expect((lastWrite() as { data?: unknown } | undefined)?.data).toEqual({
        status: 'REQUESTED',
        sellerAcceptedAt: new Date(NOW),
        expiresAt: startsAt,
      });
    });

    it('a recusa vai a DECLINED com endedBy SELLER e endedAt, sem sellerAcceptedAt', async () => {
      await attempt(() => sellerCall.declineAsSeller(service, 'seller'));

      expect((lastWrite() as { data?: unknown } | undefined)?.data).toEqual({
        status: 'DECLINED',
        endedBy: 'SELLER',
        endedAt: new Date(NOW),
      });
    });

    it.each(ACTIONS)(
      '%s grava filtrando AWAITING_SELLER e o prazo do vendedor ainda não vencido',
      async (action) => {
        await attempt(() => sellerCall[action](service, 'seller'));

        expect((lastWrite() as { where?: unknown } | undefined)?.where).toEqual(
          {
            id: 'a1',
            status: 'AWAITING_SELLER',
            expiresAt: { gt: new Date(NOW) },
          },
        );
      },
    );

    it.each(ACTIONS)('%s devolve a resposta do vendedor', async (action) => {
      expect(
        await attempt(() => sellerCall[action](service, 'seller')),
      ).toEqual({
        ok: true,
        value: expect.any(SellerAppointmentResponseDto),
      });
    });

    it('declineAsSeller grava numa transação só, sem travar o perfil do avaliador', async () => {
      await attempt(() => sellerCall.declineAsSeller(service, 'seller'));

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('acceptAsSeller grava numa transação só, sem travar o perfil do avaliador', async () => {
      await attempt(() => sellerCall.acceptAsSeller(service, 'seller'));

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('a aprovação grava o aviso ao avaliador, com a hora do CLOCK', async () => {
      await attempt(() => sellerCall.acceptAsSeller(service, 'seller'));

      expect(prisma.emailMessage.createMany).toHaveBeenCalledWith({
        data: [
          {
            kind: 'INSPECTOR_REQUEST_PENDING',
            userId: 'inspector',
            appointmentId: 'a1',
            createdAt: new Date(NOW),
            nextAttemptAt: new Date(NOW),
          },
        ],
        skipDuplicates: true,
      });
    });

    it('a aprovação que perde a corrida (409) não grava aviso', async () => {
      prisma.appointment.updateMany.mockResolvedValue({ count: 0 });

      await attempt(() => sellerCall.acceptAsSeller(service, 'seller'));

      expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
    });

    it('a recusa do vendedor grava o aviso ao comprador, com a hora do CLOCK', async () => {
      await attempt(() => sellerCall.declineAsSeller(service, 'seller'));

      expect(prisma.emailMessage.createMany).toHaveBeenCalledWith({
        data: [
          {
            kind: 'APPOINTMENT_DECLINED',
            userId: 'buyer',
            appointmentId: 'a1',
            createdAt: new Date(NOW),
            nextAttemptAt: new Date(NOW),
          },
        ],
        skipDuplicates: true,
      });
    });

    it('se a gravação da fila falhar, acceptAsSeller rejeita com o erro e não devolve a resposta', async () => {
      const failure = new Error('fila fora do ar');
      prisma.emailMessage.createMany.mockRejectedValue(failure);

      await expect(service.acceptAsSeller('a1', 'seller')).rejects.toBe(
        failure,
      );
      expect(prisma.appointment.findUniqueOrThrow).not.toHaveBeenCalled();
    });

    it.each([
      ['acceptAsSeller', 'buyer', 'Você não pode aprovar este agendamento'],
      ['acceptAsSeller', 'inspector', 'Você não pode aprovar este agendamento'],
      ['declineAsSeller', 'buyer', 'Você não pode recusar este agendamento'],
      [
        'declineAsSeller',
        'inspector',
        'Você não pode recusar este agendamento',
      ],
    ] as const)('%s por %s: 403 FORBIDDEN', async (action, user, message) => {
      expect(
        outcomeOf(await attempt(() => sellerCall[action](service, user))),
      ).toEqual({
        type: 'ForbiddenException',
        status: 403,
        body: { code: 'FORBIDDEN', message },
      });
      expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
    });

    it.each(ACTIONS)(
      '%s: 404 APPOINTMENT_NOT_FOUND para quem não participa',
      async (action) => {
        expect(
          outcomeOf(
            await attempt(() => sellerCall[action](service, 'intruso')),
          ),
        ).toEqual({
          type: 'NotFoundException',
          status: 404,
          body: {
            code: 'APPOINTMENT_NOT_FOUND',
            message: 'Agendamento não encontrado',
          },
        });
      },
    );

    it.each(ACTIONS)(
      '%s em REQUESTED (já aprovado): 409 INVALID_STATE',
      async (action) => {
        prisma.appointment.findUnique.mockResolvedValue(snapshot('REQUESTED'));

        expect(
          outcomeOf(await attempt(() => sellerCall[action](service, 'seller'))),
        ).toEqual({
          type: 'ConflictException',
          status: 409,
          body: {
            code: 'INVALID_STATE',
            message: 'Ação não permitida no estado atual',
          },
        });
        expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
      },
    );

    it.each(ACTIONS)(
      '%s com o prazo do vendedor vencido: grava EXPIRED numa transação própria, confirmada antes do 409 APPOINTMENT_EXPIRED',
      async (action) => {
        clock.set('2030-01-02T12:00:00.000Z'); // exatamente no prazo: já venceu
        const { tx, committed } = expiryTransaction();

        expect(
          outcomeOf(await attempt(() => sellerCall[action](service, 'seller'))),
        ).toEqual({
          type: 'ConflictException',
          status: 409,
          body: {
            code: 'APPOINTMENT_EXPIRED',
            message: 'O prazo para esta ação expirou',
          },
        });
        expect(committed()).toBe(true);
        expect(tx.appointment.updateManyAndReturn).toHaveBeenCalledWith({
          where: {
            id: 'a1',
            status: 'AWAITING_SELLER',
            expiresAt: { lte: new Date('2030-01-02T12:00:00.000Z') },
          },
          data: {
            status: 'EXPIRED',
            endedBy: 'SYSTEM',
            endedAt: new Date('2030-01-02T12:00:00.000Z'),
          },
          select: ENDED_SELECT,
        });
        expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
      },
    );

    it.each(ACTIONS)(
      '%s: 409 STATE_CHANGED quando outra requisição mudou o estado',
      async (action) => {
        prisma.appointment.updateMany.mockResolvedValue({ count: 0 });

        expect(
          outcomeOf(await attempt(() => sellerCall[action](service, 'seller'))),
        ).toEqual({
          type: 'ConflictException',
          status: 409,
          body: {
            code: 'STATE_CHANGED',
            message:
              'O agendamento mudou de estado; recarregue e tente novamente',
          },
        });
      },
    );
  });

  describe('avisos de resultado e de laudo (fila)', () => {
    const AFTER_START = '2030-01-03T12:01:00.000Z';

    const reportBody: SubmitInspectionReportDto = {
      items: [
        { item: 'ENGINE', result: 'OK' },
        { item: 'BODYWORK_PAINT', result: 'OK' },
        { item: 'SUSPENSION_BRAKES', result: 'OK' },
        { item: 'DOCUMENTS', result: 'OK' },
      ],
      conclusion: 'Carro em bom estado geral, vale a compra.',
    };

    const ACTIONS = {
      declineAsSeller: {
        status: 'AWAITING_SELLER',
        run: () => service.declineAsSeller('a1', 'seller'),
        notices: [['APPOINTMENT_DECLINED', 'buyer']],
      },
      accept: {
        status: 'REQUESTED',
        run: () => service.accept('a1', 'inspector'),
        notices: [
          ['APPOINTMENT_CONFIRMED', 'buyer'],
          ['APPOINTMENT_CONFIRMED', 'seller'],
        ],
      },
      decline: {
        status: 'REQUESTED',
        run: () => service.decline('a1', 'inspector'),
        notices: [
          ['APPOINTMENT_DECLINED', 'buyer'],
          ['APPOINTMENT_DECLINED', 'seller'],
        ],
      },
      submitReport: {
        status: 'ACCEPTED',
        run: () => service.submitReport('a1', 'inspector', reportBody),
        notices: [['REPORT_READY', 'buyer']],
      },
    };
    const NAMES = Object.keys(ACTIONS) as (keyof typeof ACTIONS)[];

    const withReport = (client: PrismaMock) =>
      Object.assign(client, {
        inspectionReport: {
          create: vi.fn().mockResolvedValue({ id: 'r1' }),
        },
      });

    function arrange(name: keyof typeof ACTIONS) {
      const { status } = ACTIONS[name];
      const accepted = status === 'ACCEPTED';
      if (accepted) clock.set(AFTER_START);
      prisma.appointment.findUnique.mockResolvedValue(
        snapshot(status, accepted ? { expiresAt: null } : {}),
      );
      withReport(prisma);
    }

    /** Um cliente de transação diferente do PrismaService, para saber quem gravou. */
    function separateTx(): PrismaMock {
      const tx = setupPrisma();
      withReport(tx);
      prisma.$transaction.mockImplementation(
        (fn: (client: PrismaMock) => Promise<unknown>) => fn(tx),
      );
      return tx;
    }

    it.each(NAMES)(
      '%s grava os avisos na mesma transação, depois do estado, com a hora do CLOCK',
      async (name) => {
        arrange(name);
        const tx = separateTx();

        await ACTIONS[name].run();

        const now = clock.now();
        expect(
          tx.emailMessage.createMany.mock.calls.map(
            ([args]) => args as unknown,
          ),
        ).toEqual(
          ACTIONS[name].notices.map(([kind, userId]) => ({
            data: [
              {
                kind,
                userId,
                appointmentId: 'a1',
                createdAt: now,
                nextAttemptAt: now,
              },
            ],
            skipDuplicates: true,
          })),
        );
        expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
        expect(
          tx.appointment.updateMany.mock.invocationCallOrder.at(-1),
        ).toBeLessThan(tx.emailMessage.createMany.mock.invocationCallOrder[0]);
      },
    );

    it.each(NAMES)(
      '%s que perde a corrida (409) não grava aviso',
      async (name) => {
        arrange(name);
        prisma.appointment.updateMany.mockResolvedValue({ count: 0 });

        expect(await rejectionCode(ACTIONS[name].run())).toBe('STATE_CHANGED');

        expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
      },
    );

    it.each(NAMES)(
      '%s: se a gravação da fila falhar, rejeita com o erro e não devolve a resposta',
      async (name) => {
        arrange(name);
        const failure = new Error('fila fora do ar');
        prisma.emailMessage.createMany.mockRejectedValue(failure);

        await expect(ACTIONS[name].run()).rejects.toBe(failure);

        expect(prisma.appointment.findUniqueOrThrow).not.toHaveBeenCalled();
      },
    );

    it('no accept, o lock do perfil vem antes também da gravação na fila', async () => {
      arrange('accept');
      const tx = separateTx();

      await service.accept('a1', 'inspector');

      expect(tx.emailMessage.createMany).toHaveBeenCalledTimes(2);
      expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.emailMessage.createMany.mock.invocationCallOrder[0],
      );
    });
  });

  describe('avisos de aprovação, cancelamento e vencimento (fila)', () => {
    const APPROVED = new Date(NOW);

    it('a aprovação grava também o aviso ao comprador, na mesma transação, depois do estado', async () => {
      prisma.appointment.findUnique.mockResolvedValue(
        snapshot('AWAITING_SELLER'),
      );
      const { tx } = expiryTransaction();

      await service.acceptAsSeller('a1', 'seller');

      expect(queued(tx)).toEqual([
        ['INSPECTOR_REQUEST_PENDING', 'inspector'],
        ['REQUEST_APPROVED', 'buyer'],
      ]);
      expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
      expect(
        tx.appointment.updateMany.mock.invocationCallOrder[0],
      ).toBeLessThan(tx.emailMessage.createMany.mock.invocationCallOrder[0]);
      expect(tx.emailMessage.createMany).toHaveBeenLastCalledWith({
        data: [
          {
            kind: 'REQUEST_APPROVED',
            userId: 'buyer',
            appointmentId: 'a1',
            createdAt: new Date(NOW),
            nextAttemptAt: new Date(NOW),
          },
        ],
        skipDuplicates: true,
      });
    });

    /** Arranja um cancelamento; o que o cancel lê depois de gravar vem do tx. */
    function arrangeCancel(
      status: string,
      stamps: { sellerAcceptedAt: Date | null; acceptedAt: Date | null },
    ) {
      prisma.appointment.findUnique.mockResolvedValue(
        snapshot(status, status === 'ACCEPTED' ? { expiresAt: null } : {}),
      );
      const { tx } = expiryTransaction();
      tx.appointment.findUniqueOrThrow.mockResolvedValue(stamps);
      return tx;
    }

    it.each([
      [
        'buyer',
        [
          ['APPOINTMENT_CANCELLED', 'seller'],
          ['APPOINTMENT_CANCELLED', 'inspector'],
        ],
      ],
      [
        'seller',
        [
          ['APPOINTMENT_CANCELLED', 'buyer'],
          ['APPOINTMENT_CANCELLED', 'inspector'],
        ],
      ],
      [
        'inspector',
        [
          ['APPOINTMENT_CANCELLED', 'buyer'],
          ['APPOINTMENT_CANCELLED', 'seller'],
        ],
      ],
    ])(
      'cancel de um confirmado por %s avisa os outros dois, na mesma transação, depois do estado',
      async (user, expected) => {
        const tx = arrangeCancel('ACCEPTED', {
          sellerAcceptedAt: APPROVED,
          acceptedAt: APPROVED,
        });

        await service.cancel('a1', user);

        expect(queued(tx)).toEqual(expected);
        expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
        expect(
          tx.appointment.updateMany.mock.invocationCallOrder[0],
        ).toBeLessThan(tx.emailMessage.createMany.mock.invocationCallOrder[0]);
      },
    );

    it('o aviso do cancel leva a hora do CLOCK', async () => {
      const tx = arrangeCancel('REQUESTED', {
        sellerAcceptedAt: APPROVED,
        acceptedAt: null,
      });

      await service.cancel('a1', 'buyer');

      expect(tx.emailMessage.createMany).toHaveBeenCalledWith({
        data: [
          {
            kind: 'APPOINTMENT_CANCELLED',
            userId: 'seller',
            appointmentId: 'a1',
            createdAt: new Date(NOW),
            nextAttemptAt: new Date(NOW),
          },
        ],
        skipDuplicates: true,
      });
    });

    it('cancel do comprador antes da aprovação não avisa ninguém', async () => {
      const tx = arrangeCancel('AWAITING_SELLER', {
        sellerAcceptedAt: null,
        acceptedAt: null,
      });

      await service.cancel('a1', 'buyer');

      expect(tx.appointment.updateMany).toHaveBeenCalledTimes(1);
      expect(queued(tx)).toEqual([]);
    });

    it('cancel que perde a corrida (409) não grava aviso', async () => {
      prisma.appointment.findUnique.mockResolvedValue(snapshot('REQUESTED'));
      prisma.appointment.findUniqueOrThrow.mockResolvedValue({
        sellerAcceptedAt: APPROVED,
        acceptedAt: null,
      });
      prisma.appointment.updateMany.mockResolvedValue({ count: 0 });

      expect(await rejectionCode(service.cancel('a1', 'buyer'))).toBe(
        'STATE_CHANGED',
      );

      expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
    });

    it('cancel: se a gravação da fila falhar, rejeita com o erro', async () => {
      arrangeCancel('REQUESTED', {
        sellerAcceptedAt: APPROVED,
        acceptedAt: null,
      }).emailMessage.createMany.mockRejectedValue(new Error('fila fora'));

      await expect(service.cancel('a1', 'buyer')).rejects.toThrow('fila fora');
    });

    it.each([
      ['AWAITING_SELLER', null, [['APPOINTMENT_EXPIRED', 'buyer']]],
      [
        'REQUESTED',
        APPROVED,
        [
          ['APPOINTMENT_EXPIRED', 'buyer'],
          ['APPOINTMENT_EXPIRED', 'seller'],
        ],
      ],
    ])(
      'ação num %s vencido grava os avisos na transação do EXPIRED',
      async (status, sellerAcceptedAt, expected) => {
        prisma.appointment.findUnique.mockResolvedValue(snapshot(status));
        clock.set('2030-01-02T12:00:00.000Z');
        const { tx, committed } = expiryTransaction();
        tx.appointment.updateManyAndReturn.mockResolvedValue([
          endedRow({ sellerAcceptedAt }),
        ]);

        expect(await rejectionCode(service.cancel('a1', 'buyer'))).toBe(
          'APPOINTMENT_EXPIRED',
        );

        expect(committed()).toBe(true);
        expect(queued(tx)).toEqual(expected);
        expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
      },
    );

    it('ação num vencido que outra instância já expirou (nenhuma linha) não avisa', async () => {
      prisma.appointment.findUnique.mockResolvedValue(snapshot('REQUESTED'));
      clock.set('2030-01-02T12:00:00.000Z');

      expect(await rejectionCode(service.cancel('a1', 'buyer'))).toBe(
        'APPOINTMENT_EXPIRED',
      );

      expect(prisma.appointment.updateManyAndReturn).toHaveBeenCalledTimes(1);
      expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
    });

    it('ação num vencido: se a gravação da fila falhar, sobe o erro e não o 409', async () => {
      prisma.appointment.findUnique.mockResolvedValue(snapshot('REQUESTED'));
      clock.set('2030-01-02T12:00:00.000Z');
      prisma.appointment.updateManyAndReturn.mockResolvedValue([endedRow()]);
      const failure = new Error('fila fora do ar');
      prisma.emailMessage.createMany.mockRejectedValue(failure);

      await expect(service.cancel('a1', 'buyer')).rejects.toBe(failure);
    });
  });

  describe('mensagens do 403 das ações', () => {
    it('são um texto completo por ação com rota', () => {
      expect(FORBIDDEN_ACTION_MESSAGE).toEqual({
        SELLER_ACCEPT: 'Você não pode aprovar este agendamento',
        SELLER_DECLINE: 'Você não pode recusar este agendamento',
        ACCEPT: 'Você não pode aceitar este agendamento',
        DECLINE: 'Você não pode recusar este agendamento',
        CANCEL: 'Você não pode cancelar este agendamento',
        COMPLETE_WITH_REPORT: 'Você não pode enviar o laudo deste agendamento',
      });
    });
  });

  describe('laudo (envio e leitura)', () => {
    const STARTS_AT = '2030-01-03T12:00:00.000Z';
    const AFTER_START = '2030-01-03T12:01:00.000Z';
    const CONCLUSION = 'Carro em bom estado geral, vale a compra.';

    const body: SubmitInspectionReportDto = {
      items: [
        { item: 'ENGINE', result: 'OK' },
        { item: 'BODYWORK_PAINT', result: 'ATTENTION', note: 'Risco na porta' },
        { item: 'SUSPENSION_BRAKES', result: 'OK', note: '' },
        { item: 'DOCUMENTS', result: 'OK', note: null },
      ],
      conclusion: CONCLUSION,
    };

    /** O laudo como o Prisma devolve, junto do agendamento. */
    const stored = {
      appointmentId: 'a1',
      conclusion: CONCLUSION,
      createdAt: new Date(AFTER_START),
      items: [
        { item: 'DOCUMENTS', result: 'OK', note: null },
        { item: 'ENGINE', result: 'OK', note: null },
        { item: 'SUSPENSION_BRAKES', result: 'OK', note: null },
        { item: 'BODYWORK_PAINT', result: 'ATTENTION', note: 'Risco na porta' },
      ],
    };

    let report: { create: ReturnType<typeof vi.fn> };

    beforeEach(() => {
      report = { create: vi.fn().mockResolvedValue({ id: 'r1' }) };
      Object.assign(prisma, { inspectionReport: report });
      clock.set(AFTER_START);
      prisma.appointment.findUnique.mockResolvedValue(
        snapshot('ACCEPTED', { expiresAt: null }),
      );
      prisma.appointment.findUniqueOrThrow.mockResolvedValue(
        loadedAppointment({ status: 'COMPLETED', expiresAt: null }),
      );
    });

    const submit = (user = 'inspector') =>
      attempt(() => service.submitReport('a1', user, body));
    const read = (user: string) => attempt(() => service.getReport('a1', user));

    const failure = (
      type: string,
      status: number,
      code: string,
      message: string,
    ) => ({ type, status, body: { code, message } });

    function expectNoWrites() {
      expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
      expect(report.create).not.toHaveBeenCalled();
    }

    it('grava COMPLETED filtrando ACCEPTED, sem endedAt nem endedBy', async () => {
      await submit();

      expect(lastWrite()).toEqual({
        where: { id: 'a1', status: 'ACCEPTED' },
        data: { status: 'COMPLETED' },
      });
    });

    it('cria o laudo com os 4 itens; observação ausente, nula ou vazia vira null', async () => {
      await submit();

      expect(report.create).toHaveBeenCalledWith({
        data: {
          appointmentId: 'a1',
          conclusion: CONCLUSION,
          createdAt: new Date(AFTER_START),
          items: {
            create: [
              { item: 'ENGINE', result: 'OK', note: null },
              {
                item: 'BODYWORK_PAINT',
                result: 'ATTENTION',
                note: 'Risco na porta',
              },
              { item: 'SUSPENSION_BRAKES', result: 'OK', note: null },
              { item: 'DOCUMENTS', result: 'OK', note: null },
            ],
          },
        },
      });
    });

    it('numa transação só, muda o status antes de inserir o laudo', async () => {
      const order: string[] = [];
      prisma.appointment.updateMany.mockImplementation(() => {
        order.push('status');
        return Promise.resolve({ count: 1 });
      });
      report.create.mockImplementation(() => {
        order.push('laudo');
        return Promise.resolve({ id: 'r1' });
      });

      await submit();

      expect(order).toEqual(['status', 'laudo']);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('devolve o agendamento no formato do avaliador', async () => {
      expect(await submit()).toMatchObject({
        ok: true,
        value: { myRole: 'INSPECTOR', status: 'COMPLETED' },
      });
    });

    it('aceita o envio no instante exato do startsAt', async () => {
      clock.set(STARTS_AT);

      await submit();

      expect(report.create).toHaveBeenCalledTimes(1);
    });

    it('antes do startsAt: 409 REPORT_TOO_EARLY, sem gravar', async () => {
      clock.set('2030-01-03T11:59:59.999Z');

      expect(outcomeOf(await submit())).toEqual(
        failure(
          'ConflictException',
          409,
          'REPORT_TOO_EARLY',
          'O laudo só pode ser enviado a partir do horário de início da avaliação',
        ),
      );
      expectNoWrites();
    });

    it.each(['AWAITING_SELLER', 'REQUESTED', 'PAID', 'CANCELLED', 'COMPLETED'])(
      'em %s: 409 INVALID_STATE, mesmo antes do startsAt, sem gravar',
      async (status) => {
        clock.set(NOW);
        prisma.appointment.findUnique.mockResolvedValue(snapshot(status));

        expect(outcomeOf(await submit())).toEqual(
          failure(
            'ConflictException',
            409,
            'INVALID_STATE',
            'Ação não permitida no estado atual',
          ),
        );
        expectNoWrites();
      },
    );

    it.each(['buyer', 'seller'])(
      '%s não envia o laudo: 403, mesmo antes do startsAt',
      async (user) => {
        clock.set(NOW);

        expect(outcomeOf(await submit(user))).toEqual(
          failure(
            'ForbiddenException',
            403,
            'FORBIDDEN',
            'Você não pode enviar o laudo deste agendamento',
          ),
        );
        expectNoWrites();
      },
    );

    it('quem não participa recebe 404 no envio', async () => {
      expect(outcomeOf(await submit('intruso'))).toEqual(
        failure(
          'NotFoundException',
          404,
          'APPOINTMENT_NOT_FOUND',
          'Agendamento não encontrado',
        ),
      );
      expectNoWrites();
    });

    it('409 STATE_CHANGED quando o estado mudou, sem criar o laudo', async () => {
      prisma.appointment.updateMany.mockResolvedValue({ count: 0 });

      expect(outcomeOf(await submit())).toEqual(
        failure(
          'ConflictException',
          409,
          'STATE_CHANGED',
          'O agendamento mudou de estado; recarregue e tente novamente',
        ),
      );
      expect(report.create).not.toHaveBeenCalled();
    });

    it.each(['buyer', 'seller', 'inspector'])(
      '%s lê o laudo, com os itens na ordem do enum',
      async (user) => {
        prisma.appointment.findUnique.mockResolvedValue(
          snapshot('COMPLETED', { report: stored }),
        );

        expect(await read(user)).toEqual({
          ok: true,
          value: {
            appointmentId: 'a1',
            items: [
              { item: 'ENGINE', result: 'OK', note: null },
              {
                item: 'BODYWORK_PAINT',
                result: 'ATTENTION',
                note: 'Risco na porta',
              },
              { item: 'SUSPENSION_BRAKES', result: 'OK', note: null },
              { item: 'DOCUMENTS', result: 'OK', note: null },
            ],
            conclusion: CONCLUSION,
            submittedAt: new Date(AFTER_START),
          },
        });
      },
    );

    it('quem não participa recebe 404 APPOINTMENT_NOT_FOUND na leitura', async () => {
      prisma.appointment.findUnique.mockResolvedValue(
        snapshot('COMPLETED', { report: stored }),
      );

      expect(outcomeOf(await read('intruso'))).toEqual(
        failure(
          'NotFoundException',
          404,
          'APPOINTMENT_NOT_FOUND',
          'Agendamento não encontrado',
        ),
      );
    });

    it.each(['buyer', 'seller', 'inspector'])(
      'sem laudo, %s recebe 404 REPORT_NOT_FOUND',
      async (user) => {
        prisma.appointment.findUnique.mockResolvedValue(
          snapshot('ACCEPTED', { report: null }),
        );

        expect(outcomeOf(await read(user))).toEqual(
          failure(
            'NotFoundException',
            404,
            'REPORT_NOT_FOUND',
            'Laudo não encontrado',
          ),
        );
      },
    );
  });
});
