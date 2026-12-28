import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { attempt } from '../../test/support/attempt.js';
import { FakeClock } from '../../test/support/fake-clock.js';
import type { BusinessRules } from '../config/business-rules.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { InspectorResponseDto } from './dto/inspector-response.dto.js';
import { MyInspectorProfileResponseDto } from './dto/my-inspector-profile-response.dto.js';
import type { CreateInspectorProfileDto } from './dto/create-inspector-profile.dto.js';
import type { UpdateInspectorProfileDto } from './dto/update-inspector-profile.dto.js';
import { InspectorsService } from './inspectors.service.js';

function prismaError(code: string) {
  return new Prisma.PrismaClientKnownRequestError('erro do prisma', {
    code,
    clientVersion: 'test',
    meta: { target: ['userId'] },
  });
}

/** Campos do perfil iguais na entrada, no banco e na resposta. */
const common = {
  bio: 'Mecânico há 15 anos, especialista em câmbio.',
  specialties: ['ENGINE' as const, 'BRAKES' as const],
  city: 'Barretos',
  state: 'SP',
  serviceRadiusKm: 30,
  basePriceCents: 15000,
};

/** O que o cliente envia, já validado e transformado pelo DTO. */
const dto = {
  ...common,
  address: {
    street: 'Rua das Oficinas',
    number: '123',
    complement: 'Galpão 2',
    neighborhood: 'Centro',
    zipCode: '14780000',
  },
} satisfies CreateInspectorProfileDto;

/** As colunas do endereço no banco. */
const addressColumns = {
  addressStreet: 'Rua das Oficinas',
  addressNumber: '123',
  addressComplement: 'Galpão 2',
  addressNeighborhood: 'Centro',
  addressZipCode: '14780000',
};

/** O que o Prisma devolve. */
const row = { ...common, ...addressColumns };

/** O que a resposta pública mostra. */
const publicFields = { ...common, neighborhood: 'Centro' };

const rules: BusinessRules = {
  platformFeeBps: 1000,
  minInspectionPriceCents: 5000,
  appointmentDurationMinutes: 60,
  appointmentMinNoticeHours: 24,
};

type PrismaMock = {
  inspectorProfile: {
    findUnique: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
    count: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  user: {
    update: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
  };
  emailMessage: { createMany: ReturnType<typeof vi.fn> };
  $transaction: ReturnType<typeof vi.fn>;
};

describe('InspectorsService', () => {
  let prisma: PrismaMock;
  let service: InspectorsService;

  beforeEach(() => {
    prisma = {
      inspectorProfile: {
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        findMany: vi.fn(),
        count: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
      },
      user: { update: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
      emailMessage: { createMany: vi.fn() },
      $transaction: vi.fn(),
    };
    // Forma com callback (transação interativa): chama com o próprio mock.
    // Forma de array: as "queries" já são as promises devolvidas pelos mocks.
    prisma.$transaction.mockImplementation((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: PrismaMock) => Promise<unknown>)(prisma)
        : Promise.all(arg as Promise<unknown>[]),
    );
    service = new InspectorsService(
      prisma as unknown as PrismaService,
      rules,
      new FakeClock(),
    );
  });

  describe('create', () => {
    it('cria o perfil, adiciona o role INSPECTOR e devolve o InspectorResponseDto', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue(null);
      prisma.inspectorProfile.create.mockResolvedValue({
        id: 'p1',
        userId: 'u1',
        ...row,
        verified: false,
        createdAt: new Date(),
        updatedAt: new Date(),
        user: {
          id: 'u1',
          name: 'João',
          email: 'joao@x.com',
          passwordHash: 'hash',
        },
      });

      const result = await service.create('u1', dto);

      expect(result).toBeInstanceOf(InspectorResponseDto);
      expect(result).toEqual({
        id: 'p1',
        name: 'João',
        ...publicFields,
        verified: false,
      });
      expect(result).not.toHaveProperty('passwordHash');
      expect(result).not.toHaveProperty('userId');
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: { roles: { push: 'INSPECTOR' } },
      });
    });

    it('envia ao inspectorProfile.create exatamente os campos do perfil mais o userId', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue(null);
      prisma.inspectorProfile.create.mockResolvedValue({
        id: 'p1',
        userId: 'u1',
        ...row,
        verified: false,
        createdAt: new Date(),
        updatedAt: new Date(),
        user: { id: 'u1', name: 'João' },
      });

      await service.create('u1', dto);

      expect(prisma.inspectorProfile.create).toHaveBeenCalledTimes(1);
      expect(prisma.inspectorProfile.create).toHaveBeenCalledWith({
        data: {
          bio: 'Mecânico há 15 anos, especialista em câmbio.',
          specialties: ['ENGINE', 'BRAKES'],
          city: 'Barretos',
          state: 'SP',
          serviceRadiusKm: 30,
          basePriceCents: 15000,
          ...addressColumns,
          userId: 'u1',
        },
        include: { user: true },
      });
    });

    it.each([undefined, null, ''])(
      'grava addressComplement null quando complement vem %o',
      async (complement) => {
        prisma.inspectorProfile.findUnique.mockResolvedValue(null);
        prisma.inspectorProfile.create.mockResolvedValue({
          id: 'p1',
          userId: 'u1',
          ...row,
          verified: false,
          user: { id: 'u1', name: 'João' },
        });

        await service.create('u1', {
          ...dto,
          address: { ...dto.address, complement },
        } as CreateInspectorProfileDto);

        const [{ data }] = prisma.inspectorProfile.create.mock.calls[0] as [
          { data: Record<string, unknown> },
        ];
        expect(data.addressComplement).toBeNull();
      },
    );

    it('lança ConflictException quando o usuário já tem perfil na checagem prévia', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue({ id: 'p1' });

      const promise = service.create('u1', dto);

      await expect(promise).rejects.toBeInstanceOf(ConflictException);
      await expect(promise).rejects.toThrow(
        'Você já possui perfil de avaliador',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('lança ConflictException quando o create estoura P2002 (corrida)', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue(null);
      prisma.inspectorProfile.create.mockRejectedValue(prismaError('P2002'));

      const promise = service.create('u1', dto);

      await expect(promise).rejects.toBeInstanceOf(ConflictException);
      await expect(promise).rejects.toThrow(
        'Você já possui perfil de avaliador',
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('relança sem alteração um erro do Prisma diferente de P2002', async () => {
      const error = prismaError('P2003');
      prisma.inspectorProfile.findUnique.mockResolvedValue(null);
      prisma.inspectorProfile.create.mockRejectedValue(error);

      await expect(service.create('u1', dto)).rejects.toBe(error);
    });

    it('relança sem alteração um erro genérico', async () => {
      const error = new Error('conexão perdida');
      prisma.inspectorProfile.findUnique.mockResolvedValue(null);
      prisma.inspectorProfile.create.mockRejectedValue(error);

      await expect(service.create('u1', dto)).rejects.toBe(error);
    });
  });

  describe('aviso aos administradores no create', () => {
    beforeEach(() => {
      prisma.inspectorProfile.findUnique.mockResolvedValue(null);
      prisma.inspectorProfile.create.mockResolvedValue({
        id: 'p1',
        userId: 'u1',
        ...row,
        verified: false,
        user: { id: 'u1', name: 'João' },
      });
    });

    it('grava um INSPECTOR_PROFILE_PENDING por administrador confirmado, pelo tx e com a hora do CLOCK', async () => {
      const tx = {
        inspectorProfile: { create: prisma.inspectorProfile.create },
        user: {
          update: vi.fn(),
          findMany: vi.fn().mockResolvedValue([{ id: 'a1' }, { id: 'a2' }]),
        },
        emailMessage: { createMany: vi.fn() },
      };
      prisma.$transaction.mockImplementation(
        (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
      );
      const now = new FakeClock().now();

      await service.create('u1', dto);

      expect(tx.user.findMany.mock.calls).toEqual([
        [
          {
            where: {
              roles: { has: 'ADMIN' },
              emailVerifiedAt: { not: null },
            },
            select: { id: true },
          },
        ],
      ]);
      expect(tx.emailMessage.createMany.mock.calls).toEqual([
        [
          {
            data: ['a1', 'a2'].map((userId) => ({
              kind: 'INSPECTOR_PROFILE_PENDING',
              userId,
              createdAt: now,
              nextAttemptAt: now,
            })),
            skipDuplicates: true,
          },
        ],
      ]);
    });

    it('sem administrador, não grava aviso', async () => {
      await service.create('u1', dto);

      expect(prisma.emailMessage.createMany).not.toHaveBeenCalled();
    });
  });

  describe('preço mínimo no create', () => {
    it('lança BadRequestException quando basePriceCents está abaixo do mínimo e não cria o perfil', async () => {
      const promise = service.create('u1', { ...dto, basePriceCents: 4999 });

      await expect(promise).rejects.toBeInstanceOf(BadRequestException);
      await expect(promise).rejects.toThrow(
        'O preço base precisa ser de pelo menos 5000 centavos (R$ 50,00)',
      );
      expect(prisma.inspectorProfile.create).not.toHaveBeenCalled();
    });

    it('aceita basePriceCents igual ao mínimo', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue(null);
      prisma.inspectorProfile.create.mockResolvedValue({
        id: 'p1',
        userId: 'u1',
        ...row,
        basePriceCents: 5000,
        verified: false,
        user: { id: 'u1', name: 'João' },
      });

      await expect(
        service.create('u1', { ...dto, basePriceCents: 5000 }),
      ).resolves.toBeInstanceOf(InspectorResponseDto);
    });
  });

  describe('preço mínimo no update', () => {
    const stored = {
      id: 'p1',
      userId: 'u1',
      ...row,
      verified: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    it('lança BadRequestException quando basePriceCents vem no corpo abaixo do mínimo e não atualiza', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue(stored);

      const promise = service.update('u1', { basePriceCents: 100 });

      await expect(promise).rejects.toBeInstanceOf(BadRequestException);
      await expect(promise).rejects.toThrow(
        'O preço base precisa ser de pelo menos 5000 centavos (R$ 50,00)',
      );
      expect(prisma.inspectorProfile.update).not.toHaveBeenCalled();
    });

    it('não confere o preço quando basePriceCents não vem no corpo (perfil antigo abaixo do mínimo continua editável)', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue({
        ...stored,
        basePriceCents: 1000,
      });
      prisma.inspectorProfile.update.mockResolvedValue({
        ...stored,
        basePriceCents: 1000,
        bio: 'Bio nova com mais de vinte caracteres.',
        user: { id: 'u1', name: 'João' },
      });

      await expect(
        service.update('u1', { bio: 'Bio nova com mais de vinte caracteres.' }),
      ).resolves.toBeInstanceOf(InspectorResponseDto);
    });
  });

  describe('update', () => {
    const existing = {
      id: 'p1',
      userId: 'u1',
      ...row,
      verified: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const NEW_BIO = 'Mecânico há 20 anos, especialista em suspensão.';

    function updatedProfile(changes: Partial<CreateInspectorProfileDto>) {
      return { ...existing, ...changes, user: { id: 'u1', name: 'João' } };
    }

    it('envia ao inspectorProfile.update todos os campos informados', async () => {
      const changes = {
        bio: 'Mecânico há 20 anos, especialista em suspensão.',
        specialties: ['SUSPENSION'],
        city: 'Ribeirão Preto',
        state: 'MG',
        serviceRadiusKm: 50,
        basePriceCents: 20000,
        address: {
          street: 'Avenida Nova',
          number: 'S/N',
          neighborhood: 'Jardim',
          zipCode: '14010000',
        },
      } satisfies UpdateInspectorProfileDto;
      prisma.inspectorProfile.findUnique.mockResolvedValue(existing);
      prisma.inspectorProfile.update.mockResolvedValue(updatedProfile(changes));

      await service.update('u1', changes);

      expect(prisma.inspectorProfile.update).toHaveBeenCalledTimes(1);
      expect(prisma.inspectorProfile.update).toHaveBeenCalledWith({
        where: { userId: 'u1' },
        data: {
          bio: 'Mecânico há 20 anos, especialista em suspensão.',
          specialties: ['SUSPENSION'],
          city: 'Ribeirão Preto',
          state: 'MG',
          serviceRadiusKm: 50,
          basePriceCents: 20000,
          addressStreet: 'Avenida Nova',
          addressNumber: 'S/N',
          // O endereço é trocado inteiro: o complemento antigo não sobra.
          addressComplement: null,
          addressNeighborhood: 'Jardim',
          addressZipCode: '14010000',
        },
        include: { user: true },
      });
    });

    it('não altera os campos ausentes no update parcial', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue(existing);
      prisma.inspectorProfile.update.mockResolvedValue(
        updatedProfile({ bio: NEW_BIO }),
      );

      await service.update('u1', { bio: NEW_BIO });

      const [{ data }] = prisma.inspectorProfile.update.mock.calls[0] as [
        { data: Record<string, unknown> },
      ];
      expect(data.bio).toBe(NEW_BIO);
      // Para o Prisma, undefined significa "não alterar este campo".
      for (const field of [
        'specialties',
        'city',
        'state',
        'serviceRadiusKm',
        'basePriceCents',
        'addressStreet',
        'addressNumber',
        'addressComplement',
        'addressNeighborhood',
        'addressZipCode',
      ]) {
        expect(data[field]).toBeUndefined();
      }
    });

    it('não repassa ao Prisma campos que não estão no DTO (ex.: verified, userId)', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue(existing);
      prisma.inspectorProfile.update.mockResolvedValue(
        updatedProfile({ bio: NEW_BIO }),
      );
      const withExtras = {
        bio: NEW_BIO,
        verified: true,
        userId: 'outro',
      } as UpdateInspectorProfileDto;

      await service.update('u1', withExtras);

      const [{ data }] = prisma.inspectorProfile.update.mock.calls[0] as [
        { data: Record<string, unknown> },
      ];
      expect(data).not.toHaveProperty('verified');
      expect(data).not.toHaveProperty('userId');
    });

    it('devolve o perfil atualizado como InspectorResponseDto', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue(existing);
      prisma.inspectorProfile.update.mockResolvedValue(
        updatedProfile({ bio: NEW_BIO }),
      );

      const result = await service.update('u1', { bio: NEW_BIO });

      expect(result).toBeInstanceOf(InspectorResponseDto);
      expect(result).toEqual({
        id: 'p1',
        name: 'João',
        ...publicFields,
        bio: NEW_BIO,
        verified: false,
      });
    });

    it('lança NotFoundException quando o usuário não tem perfil', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue(null);

      const promise = service.update('u1', { bio: NEW_BIO });

      await expect(promise).rejects.toBeInstanceOf(NotFoundException);
      await expect(promise).rejects.toThrow(
        'Perfil de avaliador não encontrado',
      );
      expect(prisma.inspectorProfile.update).not.toHaveBeenCalled();
    });

    describe('city, state e address vêm juntos', () => {
      const city = 'Ribeirão Preto';
      const state = 'SP';
      const { address } = dto;

      /** O erro do update, ou null se ele gravou. */
      function updateError(changes: UpdateInspectorProfileDto) {
        return service.update('u1', changes).then(
          () => null,
          (reason: unknown) => reason as BadRequestException,
        );
      }

      it.each<[string, UpdateInspectorProfileDto]>([
        ['só city', { city }],
        ['só state', { state }],
        ['só address', { address }],
        ['city e state', { city, state }],
        ['city e address', { city, address }],
        ['state e address', { state, address }],
      ])(
        'lança BadRequestException com %s, sem consultar nem gravar',
        async (_name, changes) => {
          prisma.inspectorProfile.findUnique.mockResolvedValue(existing);
          prisma.inspectorProfile.update.mockResolvedValue(
            updatedProfile(changes),
          );

          const error = await updateError(changes);

          expect(error).toBeInstanceOf(BadRequestException);
          // Em lista, como no ValidationPipe: vira VALIDATION_FAILED no filtro.
          expect(error?.getResponse()).toMatchObject({
            message: ['city, state e address precisam ser enviados juntos'],
          });
          expect(prisma.inspectorProfile.findUnique).not.toHaveBeenCalled();
          expect(prisma.inspectorProfile.update).not.toHaveBeenCalled();
        },
      );

      it('responde o 400 do preço mínimo antes do de city, state e address', async () => {
        const error = await updateError({ city, basePriceCents: 100 });

        expect(error?.getResponse()).toMatchObject({
          code: 'PRICE_BELOW_MINIMUM',
        });
      });
    });
  });

  describe('findMine', () => {
    const profile = {
      id: 'p1',
      userId: 'u1',
      ...row,
      verified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      user: {
        id: 'u1',
        name: 'João',
        email: 'joao@x.com',
        passwordHash: 'hash',
      },
    };

    it('busca o perfil pelo userId incluindo o usuário', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue(profile);

      await service.findMine('u1');

      expect(prisma.inspectorProfile.findUnique).toHaveBeenCalledWith({
        where: { userId: 'u1' },
        include: { user: true },
      });
    });

    it('devolve o perfil como InspectorResponseDto sem dados sensíveis', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue(profile);

      const result = await service.findMine('u1');

      expect(result).toBeInstanceOf(InspectorResponseDto);
      expect(result).toEqual({
        id: 'p1',
        name: 'João',
        ...publicFields,
        verified: true,
        platformFeeBps: 1000,
        estimatedPayoutCents: 13500,
        address: dto.address,
      });
      expect(JSON.stringify(result)).not.toContain('passwordHash');
      expect(result).not.toHaveProperty('userId');
    });

    it('devolve MyInspectorProfileResponseDto com a comissão atual e o repasse estimado do preço base', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue({
        ...profile,
        basePriceCents: 12345,
      });

      const result = await service.findMine('u1');

      expect(result).toBeInstanceOf(MyInspectorProfileResponseDto);
      // 12345 com 1000 bps: comissão floor((12345*1000 + 5000)/10000) = 1235
      expect(result).toMatchObject({
        platformFeeBps: 1000,
        estimatedPayoutCents: 11110,
      });
    });

    it('lança NotFoundException quando o usuário não tem perfil', async () => {
      prisma.inspectorProfile.findUnique.mockResolvedValue(null);

      const promise = service.findMine('u1');

      await expect(promise).rejects.toBeInstanceOf(NotFoundException);
      await expect(promise).rejects.toThrow(
        'Perfil de avaliador não encontrado',
      );
    });
  });

  describe('findOne', () => {
    const found = {
      id: 'p1',
      userId: 'u1',
      ...row,
      verified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      user: { name: 'João' },
    };

    it('busca pelo id só entre os verificados, carregando do usuário só o nome', async () => {
      prisma.inspectorProfile.findFirst.mockResolvedValue(found);

      await attempt(() => service.findOne('p1'));

      expect(prisma.inspectorProfile.findFirst.mock.calls).toEqual([
        [
          {
            where: { id: 'p1', verified: true },
            include: { user: { select: { name: true } } },
          },
        ],
      ]);
    });

    it('devolve o avaliador como InspectorResponseDto só com os campos públicos', async () => {
      prisma.inspectorProfile.findFirst.mockResolvedValue(found);

      const result = await attempt(() => service.findOne('p1'));

      expect(result).toEqual({
        ok: true,
        value: { id: 'p1', name: 'João', ...publicFields, verified: true },
      });
      expect(result).toMatchObject({
        value: expect.any(InspectorResponseDto),
      });
    });

    it('lança 404 INSPECTOR_NOT_FOUND quando não há avaliador verificado com o id', async () => {
      prisma.inspectorProfile.findFirst.mockResolvedValue(null);

      const result = await attempt(() => service.findOne('p1'));

      expect(result).toMatchObject({
        ok: false,
        error: expect.any(NotFoundException),
      });
      expect(result).toMatchObject({
        error: {
          response: {
            code: 'INSPECTOR_NOT_FOUND',
            message: 'Avaliador não encontrado',
          },
        },
      });
    });
  });

  describe('findAllVerified', () => {
    const PAGE = { page: 1, limit: 20 };

    /** Quem pode receber pedido: verificado, com endereço e preço no mínimo. */
    const BOOKABLE = {
      verified: true,
      addressNeighborhood: { not: null },
      basePriceCents: { gte: rules.minInspectionPriceCents },
    };
    /** Da consulta da lista, do usuário só o nome. */
    const NAME_ONLY = { include: { user: { select: { name: true } } } };
    const RECENT_ORDER = [{ createdAt: 'desc' }, { id: 'desc' }];
    const PRICE_ORDER = [
      { basePriceCents: 'asc' },
      { createdAt: 'desc' },
      { id: 'desc' },
    ];

    function verifiedProfile(id: string, name: string) {
      return {
        id,
        userId: `u-${id}`,
        ...row,
        verified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        user: { name },
      };
    }

    beforeEach(() => {
      prisma.inspectorProfile.findMany.mockResolvedValue([]);
      prisma.inspectorProfile.count.mockResolvedValue(0);
    });

    it('sem filtros, busca só quem pode receber pedido e do usuário só o nome', async () => {
      await service.findAllVerified(PAGE);

      expect(prisma.inspectorProfile.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: BOOKABLE, ...NAME_ONLY }),
      );
    });

    it('pagina com desempate por id (createdAt desc, id desc)', async () => {
      await service.findAllVerified(PAGE);

      expect(prisma.inspectorProfile.findMany).toHaveBeenCalledWith({
        where: BOOKABLE,
        ...NAME_ONLY,
        orderBy: RECENT_ORDER,
        skip: 0,
        take: 20,
      });
    });

    it('filtra por cidade sem diferenciar maiúsculas e por estado, no findMany e no count', async () => {
      await service.findAllVerified({ ...PAGE, city: 'Barretos', state: 'SP' });

      const where = {
        ...BOOKABLE,
        city: { equals: 'Barretos', mode: 'insensitive' },
        state: 'SP',
      };
      expect(prisma.inspectorProfile.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where }),
      );
      expect(prisma.inspectorProfile.count).toHaveBeenCalledWith({ where });
    });

    it('cidade vazia não filtra', async () => {
      await service.findAllVerified({ ...PAGE, city: '' });

      expect(prisma.inspectorProfile.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: BOOKABLE }),
      );
    });

    it('sort RECENT ordena por createdAt desc e id desc', async () => {
      await service.findAllVerified({ ...PAGE, sort: 'RECENT' });

      expect(prisma.inspectorProfile.findMany).toHaveBeenCalledWith({
        where: BOOKABLE,
        ...NAME_ONLY,
        orderBy: RECENT_ORDER,
        skip: 0,
        take: 20,
      });
    });

    it('sort PRICE_ASC ordena por preço, depois createdAt desc e id desc', async () => {
      await service.findAllVerified({ ...PAGE, sort: 'PRICE_ASC' });

      expect(prisma.inspectorProfile.findMany).toHaveBeenCalledWith({
        where: BOOKABLE,
        ...NAME_ONLY,
        orderBy: PRICE_ORDER,
        skip: 0,
        take: 20,
      });
    });

    it('calcula o skip a partir de page e limit', async () => {
      await service.findAllVerified({ page: 3, limit: 2 });

      expect(prisma.inspectorProfile.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 4, take: 2 }),
      );
    });

    it('conta com o mesmo where do findMany, na mesma transação', async () => {
      await service.findAllVerified(PAGE);

      expect(prisma.inspectorProfile.count).toHaveBeenCalledWith({
        where: BOOKABLE,
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$transaction).toHaveBeenCalledWith([
        prisma.inspectorProfile.findMany.mock.results[0].value,
        prisma.inspectorProfile.count.mock.results[0].value,
      ]);
    });

    it('mapeia cada perfil para InspectorResponseDto e devolve { items, total, page, limit }', async () => {
      prisma.inspectorProfile.findMany.mockResolvedValue([
        verifiedProfile('p1', 'João'),
        verifiedProfile('p2', 'Ana'),
      ]);
      prisma.inspectorProfile.count.mockResolvedValue(7);

      const result = await service.findAllVerified({ page: 2, limit: 2 });

      expect(result.items[0]).toBeInstanceOf(InspectorResponseDto);
      expect(result.items[1]).toBeInstanceOf(InspectorResponseDto);
      expect(result).toEqual({
        items: [
          { id: 'p1', name: 'João', ...publicFields, verified: true },
          { id: 'p2', name: 'Ana', ...publicFields, verified: true },
        ],
        total: 7,
        page: 2,
        limit: 2,
      });
      expect(JSON.stringify(result)).not.toContain('passwordHash');
    });

    it('a lista pública não traz platformFeeBps nem estimatedPayoutCents', async () => {
      prisma.inspectorProfile.findMany.mockResolvedValue([
        {
          id: 'p1',
          userId: 'u1',
          ...row,
          verified: true,
          user: { name: 'João' },
        },
      ]);
      prisma.inspectorProfile.count.mockResolvedValue(1);

      const {
        items: [item],
      } = await service.findAllVerified(PAGE);

      expect(item).not.toBeInstanceOf(MyInspectorProfileResponseDto);
      expect(item).not.toHaveProperty('platformFeeBps');
      expect(item).not.toHaveProperty('estimatedPayoutCents');
    });

    it('devolve página vazia quando não há perfis verificados', async () => {
      await expect(service.findAllVerified(PAGE)).resolves.toEqual({
        items: [],
        total: 0,
        page: 1,
        limit: 20,
      });
    });
  });
});
