import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  AppointmentActor,
  AppointmentStatus,
  FuelType,
  ListingStatus,
  Role,
  Specialty,
  Transmission,
} from '../src/generated/prisma/client.js';
import { appointmentResponseSchema } from '../src/appointments/dto/appointment-response.dto.js';
import { closeTestApp, createTestApp } from './support/test-app.js';

type Schema = Record<string, unknown> & {
  properties?: Record<string, Schema>;
  items?: Schema;
};
type Param = { name: string; in: string; schema: Schema };
type Response = {
  description: string;
  content?: Record<string, { schema: Schema }>;
};
type Operation = {
  operationId?: string;
  parameters?: Param[];
  requestBody?: unknown;
  security?: unknown[];
  responses: Record<string, Response>;
};
type Doc = {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, Schema> };
};

const ERROR_REF = { $ref: '#/components/schemas/ErrorResponseDto' };

/** Todas as operações do documento, como "MÉTODO /caminho". */
function operations(doc: Doc): [string, Operation][] {
  return Object.entries(doc.paths).flatMap(([path, ops]) =>
    Object.entries(ops).map(
      ([method, op]) =>
        [`${method.toUpperCase()} ${path}`, op] as [string, Operation],
    ),
  );
}

function errorSchema(op: Operation, status: string): Schema | undefined {
  return op.responses[status]?.content?.['application/json']?.schema;
}

/** Percorre schemas aninhados (properties, items, allOf...) e devolve os que casam. */
function findSchemas(
  node: unknown,
  match: (s: Schema) => boolean,
  found: Schema[] = [],
): Schema[] {
  if (Array.isArray(node)) {
    for (const item of node) findSchemas(item, match, found);
  } else if (node && typeof node === 'object') {
    if (match(node as Schema)) found.push(node as Schema);
    for (const value of Object.values(node)) findSchemas(value, match, found);
  }
  return found;
}

/** Cada `enum` do documento com o caminho até ele (ex.: components/schemas/X/properties/y). */
function enumLocations(
  node: unknown,
  path: string[] = [],
  found: { path: string[]; values: unknown[] }[] = [],
) {
  if (Array.isArray(node)) {
    node.forEach((item, i) => enumLocations(item, [...path, String(i)], found));
  } else if (node && typeof node === 'object') {
    const values = (node as Schema).enum;
    if (Array.isArray(values)) found.push({ path: [...path, 'enum'], values });
    for (const [key, value] of Object.entries(node))
      enumLocations(value, [...path, key], found);
  }
  return found;
}

/**
 * Enum inline permitido: só a propriedade discriminadora de uma variante de
 * oneOf (ex.: myRole), com um único valor, que é a chave do mapping que
 * aponta para aquela variante. O OpenAPI 3.0 não tem const; trocar pelo enum
 * nomeado faria os geradores perderem o estreitamento por variante.
 */
function isDiscriminatorLiteral(
  doc: Doc,
  path: string[],
  values: unknown[],
): boolean {
  const [c, s, schemaName, p, property, ...rest] = path;
  if (
    c !== 'components' ||
    s !== 'schemas' ||
    p !== 'properties' ||
    rest.length > 0
  )
    return false;
  if (values.length !== 1) return false;
  const ref = `#/components/schemas/${schemaName}`;
  const discriminators = findSchemas(doc, (n) => Boolean(n.discriminator)).map(
    (n) =>
      n.discriminator as {
        propertyName: string;
        mapping: Record<string, string>;
      },
  );
  return discriminators.some(
    (d) =>
      d.propertyName === property && d.mapping[values[0] as string] === ref,
  );
}

/** Tabela aprovada de operationIds: [método, caminho, operationId]. Rota nova entra aqui. */
const OPERATION_IDS: [string, string, string][] = [
  ['post', '/auth/register', 'registerUser'],
  ['post', '/auth/login', 'login'],
  ['post', '/auth/logout', 'logout'],
  ['get', '/auth/me', 'getCurrentUser'],
  ['post', '/auth/email-verification/request', 'requestEmailVerification'],
  ['post', '/auth/email-verification/confirm', 'confirmEmailVerification'],
  ['post', '/auth/password-reset/request', 'requestPasswordReset'],
  ['post', '/auth/password-reset/confirm', 'resetPassword'],
  ['post', '/auth/personal-data', 'savePersonalData'],
  ['get', '/auth/personal-data', 'getPersonalData'],
  ['post', '/auth/phone/request', 'requestPhoneCode'],
  ['post', '/auth/phone/confirm', 'confirmPhone'],
  ['get', '/auth/phone', 'getPhone'],
  ['get', '/inspectors', 'listInspectors'],
  ['post', '/inspectors/me', 'createMyInspectorProfile'],
  ['get', '/inspectors/me', 'getMyInspectorProfile'],
  ['patch', '/inspectors/me', 'updateMyInspectorProfile'],
  ['get', '/inspectors/{id}', 'getInspector'],
  ['get', '/inspectors/{id}/available-slots', 'listInspectorAvailableSlots'],
  ['get', '/admin/inspectors', 'listInspectorsForAdmin'],
  ['post', '/admin/inspectors/{id}/verify', 'verifyInspector'],
  ['post', '/admin/inspectors/{id}/unverify', 'unverifyInspector'],
  ['get', '/listings', 'listListings'],
  ['post', '/listings', 'createListing'],
  ['get', '/listings/mine', 'listMyListings'],
  ['get', '/listings/mine/{id}', 'getMyListing'],
  ['get', '/listings/{id}', 'getListing'],
  ['patch', '/listings/{id}', 'updateListing'],
  ['delete', '/listings/{id}', 'archiveListing'],
  ['post', '/listings/{id}/pause', 'pauseListing'],
  ['post', '/listings/{id}/activate', 'activateListing'],
  ['post', '/listings/{id}/mark-sold', 'markListingSold'],
  ['post', '/listings/{id}/photos', 'uploadListingPhoto'],
  ['put', '/listings/{id}/photos/order', 'reorderListingPhotos'],
  ['delete', '/listings/{id}/photos/{photoId}', 'deleteListingPhoto'],
  ['get', '/photos/{photoId}/{variant}', 'getPhoto'],
  ['post', '/appointments', 'createAppointment'],
  ['get', '/appointments', 'listAppointments'],
  ['get', '/appointments/{id}', 'getAppointment'],
  ['post', '/appointments/{id}/accept', 'acceptAppointment'],
  ['post', '/appointments/{id}/decline', 'declineAppointment'],
  ['post', '/appointments/{id}/cancel', 'cancelAppointment'],
  ['post', '/appointments/{id}/seller-accept', 'acceptAppointmentAsSeller'],
  ['post', '/appointments/{id}/seller-decline', 'declineAppointmentAsSeller'],
  ['post', '/appointments/{id}/report', 'submitAppointmentReport'],
  ['get', '/appointments/{id}/report', 'getAppointmentReport'],
];

const NAMED_ENUMS: Record<string, string[]> = {
  ErrorCode: [],
  BrazilianState: [],
  AppointmentStatus: Object.values(AppointmentStatus),
  AppointmentActor: Object.values(AppointmentActor),
  // CONFIRM não tem rota, mas fica: enum do contrato não perde valor.
  AppointmentAction: [
    'ACCEPT',
    'DECLINE',
    'CONFIRM',
    'CANCEL',
    'SELLER_ACCEPT',
    'SELLER_DECLINE',
    'COMPLETE_WITH_REPORT',
  ],
  InspectionItem: [
    'ENGINE',
    'BODYWORK_PAINT',
    'SUSPENSION_BRAKES',
    'DOCUMENTS',
  ],
  InspectionResult: ['OK', 'ATTENTION', 'PROBLEM'],
  AppointmentParticipant: ['BUYER', 'SELLER', 'INSPECTOR'],
  Specialty: Object.values(Specialty),
  FuelType: Object.values(FuelType),
  Transmission: Object.values(Transmission),
  ListingStatus: Object.values(ListingStatus),
  Role: Object.values(Role),
  InspectorSort: ['RECENT', 'PRICE_ASC'],
  AppointmentSort: ['RECENT', 'STARTS_AT_ASC'],
  PhotoVariant: ['card', 'full'],
  AdminInspectorStatus: ['PENDING', 'VERIFIED'],
};

const enumRef = (name: string) => ({ $ref: `#/components/schemas/${name}` });

/**
 * Propriedade (não array) que aponta para um enum nomeado: o @nestjs/swagger
 * sempre põe o $ref num allOf de um item (equivalente ao $ref direto).
 */
const enumProperty = (name: string) => ({ allOf: [enumRef(name)] });

describe('Contrato OpenAPI (e2e)', () => {
  let app: INestApplication<App>;
  let doc: Doc;

  beforeAll(async () => {
    app = await createTestApp();
    doc = (await request(app.getHttpServer()).get('/docs-json').expect(200))
      .body as Doc;
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  // undefined quando a rota não está no documento: a asserção falha com diff.
  const op = (method: string, path: string) => doc.paths[path]?.[method];

  it('o /docs-json é igual ao openapi.json versionado na raiz do repositório', () => {
    const versioned = JSON.parse(
      readFileSync(new URL('../openapi.json', import.meta.url), 'utf8'),
    ) as Doc;

    expect(doc).toEqual(versioned);
  });

  describe('code do erro', () => {
    it('o ErrorResponseDto tem code obrigatório, referenciando o enum nomeado ErrorCode', () => {
      const error = doc.components.schemas.ErrorResponseDto;

      // Com description/example ao lado, o @nestjs/swagger põe o $ref num allOf.
      expect(error.properties?.code?.allOf).toEqual([
        { $ref: '#/components/schemas/ErrorCode' },
      ]);
      expect(error.required).toContain('code');
    });

    it('o ErrorCode é um enum de strings em SCREAMING_SNAKE_CASE', () => {
      const errorCode = doc.components.schemas.ErrorCode;

      expect(errorCode.type).toBe('string');
      expect(Array.isArray(errorCode.enum)).toBe(true);
      for (const value of errorCode.enum as string[]) {
        expect(value).toMatch(/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/);
      }
      expect(errorCode.enum).toEqual(
        expect.arrayContaining([
          'VALIDATION_FAILED',
          'ROUTE_NOT_FOUND',
          'INTERNAL_ERROR',
        ]),
      );
    });

    it('o ErrorCode avisa que a lista pode crescer', () => {
      expect(doc.components.schemas.ErrorCode.description).toContain(
        'A lista pode crescer; trate code desconhecido pelo status HTTP.',
      );
    });

    it.each(['USER_NOT_FOUND', 'METHOD_NOT_ALLOWED'])(
      'o ErrorCode não tem %s (removido antes do front)',
      (code) => {
        expect(doc.components.schemas.ErrorCode.enum).not.toContain(code);
      },
    );
  });

  describe('operationId', () => {
    // Convenção: <verbo><Recurso> em camelCase, explícito em @ApiOperationId.
    // Sem ele, a operationIdFactory de buildOpenApiDocument devolve o
    // sentinela MISSING_OPERATION_ID_<Controller>_<método>.
    it('toda operação tem operationId explícito em camelCase (sem o sentinela nem o padrão Controller_método)', () => {
      for (const [name, operation] of operations(doc)) {
        expect({ name, operationId: operation.operationId }).toEqual({
          name,
          operationId: expect.stringMatching(/^[a-z][a-zA-Z0-9]*$/),
        });
      }
    });

    it('nenhum operationId se repete', () => {
      const ids = operations(doc).map(([, operation]) => operation.operationId);

      expect(new Set(ids).size).toBe(ids.length);
    });

    it.each(OPERATION_IDS)(
      '%s %s tem operationId %s',
      (method, path, operationId) => {
        expect(op(method, path)?.operationId).toBe(operationId);
      },
    );

    it('a tabela OPERATION_IDS cobre exatamente as operações do documento', () => {
      const documented = operations(doc)
        .map(([name]) => name)
        .sort();
      const table = OPERATION_IDS.map(
        ([method, path]) => `${method.toUpperCase()} ${path}`,
      ).sort();

      expect(documented).toEqual(table);
    });
  });

  describe('enums nomeados', () => {
    it('nenhum enum sai inline: todo enum é um schema de components.schemas (exceto o literal do discriminador)', () => {
      const inline = enumLocations(doc)
        .filter(
          ({ path }) =>
            !(
              path.length === 4 &&
              path[0] === 'components' &&
              path[1] === 'schemas' &&
              path[3] === 'enum'
            ),
        )
        .filter(
          ({ path, values }) =>
            !isDiscriminatorLiteral(doc, path.slice(0, -1), values),
        )
        .map(({ path }) => path.join('/'));

      expect(inline).toEqual([]);
    });

    it('a isenção vale só para o myRole das três variantes de agendamento, cada uma com o próprio valor', () => {
      const exempt = enumLocations(doc)
        .filter(({ path, values }) =>
          isDiscriminatorLiteral(doc, path.slice(0, -1), values),
        )
        .map(({ path, values }) => [path.join('/'), values]);

      expect(exempt).toEqual([
        [
          'components/schemas/BuyerAppointmentResponseDto/properties/myRole/enum',
          ['BUYER'],
        ],
        [
          'components/schemas/SellerAppointmentResponseDto/properties/myRole/enum',
          ['SELLER'],
        ],
        [
          'components/schemas/InspectorAppointmentResponseDto/properties/myRole/enum',
          ['INSPECTOR'],
        ],
      ]);
    });

    it.each([
      ['o valor de outra variante', 'myRole', ['SELLER']],
      ['uma propriedade que não é a discriminadora', 'status', ['BUYER']],
      ['um enum com mais de um valor', 'myRole', ['BUYER', 'SELLER']],
    ])('a isenção não vale para %s', (_case, property, values) => {
      const path = [
        'components',
        'schemas',
        'BuyerAppointmentResponseDto',
        'properties',
        property as string,
      ];

      expect(isDiscriminatorLiteral(doc, path, values as string[])).toBe(false);
    });

    it.each(Object.keys(NAMED_ENUMS))(
      'o enum nomeado %s existe como schema string e é referenciado',
      (name) => {
        const schema = doc.components.schemas[name];

        expect(schema).toMatchObject({ type: 'string' });
        if (NAMED_ENUMS[name].length > 0)
          expect(schema.enum).toEqual(NAMED_ENUMS[name]);
        expect(
          findSchemas(doc, (s) => s.$ref === enumRef(name).$ref).length,
        ).toBeGreaterThan(0);
      },
    );

    it('todo schema de enum em components é referenciado em algum lugar (sem enum órfão)', () => {
      const enumSchemas = Object.entries(doc.components.schemas)
        .filter(([, schema]) => Array.isArray(schema.enum))
        .map(([name]) => name);

      expect(enumSchemas.sort()).toEqual(Object.keys(NAMED_ENUMS).sort());
    });

    const OPEN_ENUM =
      'A lista pode crescer; trate valor desconhecido sem quebrar.';

    // Descrição neutra do próprio enum; a do campo (ex.: "Quem encerrou...") fica no campo.
    it.each([
      ['AppointmentStatus', `Estado do agendamento. ${OPEN_ENUM}`],
      [
        'AppointmentActor',
        `Quem executou uma ação no agendamento: comprador, vendedor, avaliador ou o sistema (expiração). ${OPEN_ENUM}`,
      ],
      ['AppointmentAction', `Ação sobre o agendamento. ${OPEN_ENUM}`],
      ['Role', `Papel global do usuário na plataforma. ${OPEN_ENUM}`],
      ['AppointmentParticipant', 'Papel de um usuário num agendamento.'],
      ['Specialty', 'Especialidade do avaliador.'],
      ['FuelType', 'Tipo de combustível do veículo.'],
      ['Transmission', 'Tipo de câmbio do veículo.'],
      ['ListingStatus', 'Status do anúncio.'],
    ])('o enum %s tem descrição própria e neutra', (name, description) => {
      expect(doc.components.schemas[name].description).toBe(description);
    });

    it.each([
      'AppointmentStatus',
      'AppointmentAction',
      'AppointmentActor',
      'Role',
    ])('o enum de resposta %s avisa que a lista pode crescer', (name) => {
      expect(doc.components.schemas[name].description).toContain(OPEN_ENUM);
    });

    it.each([
      [
        'BuyerAppointmentResponseDto',
        'endedBy',
        'AppointmentActor',
        'Quem encerrou (recusa, cancelamento ou expiração)',
      ],
      [
        'BuyerAppointmentResponseDto',
        'availableActions',
        'AppointmentAction',
        'Ações que quem chama pode executar agora',
      ],
      ['CurrentUserResponseDto', 'roles', 'Role', 'Roles atuais do usuário'],
    ])(
      '%s.%s mantém a descrição do campo, diferente da do enum %s',
      (schema, field, enumName, fieldDescription) => {
        const description = doc.components.schemas[schema].properties?.[field]
          ?.description as string;

        expect(description).toContain(fieldDescription);
        expect(doc.components.schemas[enumName].description).not.toContain(
          fieldDescription,
        );
      },
    );

    it.each([
      ['status', 'AppointmentStatus'],
      ['as', 'AppointmentParticipant'],
    ])(
      'o parâmetro %s de GET /appointments referencia %s',
      (name, enumName) => {
        const param = op('get', '/appointments').parameters?.find(
          (p) => p.name === name,
        );

        expect(param?.schema).toEqual(enumRef(enumName));
      },
    );

    const appointmentsParam = (name: string) =>
      op('get', '/appointments').parameters?.find(
        (p) => p.name === name && p.in === 'query',
      ) as (Param & { description?: string }) | undefined;

    it('o parâmetro sort de GET /appointments referencia AppointmentSort, com RECENT de padrão', () => {
      expect(appointmentsParam('sort')?.schema ?? {}).toMatchObject({
        allOf: [enumRef('AppointmentSort')],
        default: 'RECENT',
      });
    });

    it('o enum AppointmentSort tem descrição própria e neutra', () => {
      expect(doc.components.schemas.AppointmentSort?.description).toBe(
        'Ordem da lista de agendamentos.',
      );
    });

    it.each(['startsFrom', 'startsBefore'])(
      'o parâmetro %s de GET /appointments é date-time, com tamanho máximo, formato fechado e o aviso de codificar o + do fuso',
      (name) => {
        const param = appointmentsParam(name);

        expect(param?.schema ?? {}).toMatchObject({
          type: 'string',
          format: 'date-time',
          maxLength: 29,
          pattern: expect.any(String),
        });
        expect(param?.description ?? '').toContain('%2B');
      },
    );

    it('o 400 de GET /appointments cita startsFrom, startsBefore e sort', () => {
      const { description } = op('get', '/appointments').responses['400'];

      for (const name of ['startsFrom', 'startsBefore', 'sort'])
        expect(description).toContain(name);
    });

    it.each([
      'BuyerAppointmentResponseDto',
      'SellerAppointmentResponseDto',
      'InspectorAppointmentResponseDto',
    ])(
      '%s referencia AppointmentStatus, AppointmentAction e, anulável, AppointmentActor',
      (name) => {
        const props = doc.components.schemas[name].properties ?? {};

        expect(props.status).toEqual(enumProperty('AppointmentStatus'));
        expect(props.availableActions).toMatchObject({
          type: 'array',
          items: enumRef('AppointmentAction'),
        });
        // No 3.0, irmãos de $ref são ignorados: o nullable precisa do allOf.
        expect(props.endedBy).toMatchObject({
          allOf: [enumRef('AppointmentActor')],
          nullable: true,
        });
        expect(props.endedBy).not.toHaveProperty('$ref');
      },
    );

    it.each([
      'InspectorResponseDto',
      'MyInspectorProfileResponseDto',
      'CreateInspectorProfileDto',
      'UpdateInspectorProfileDto',
    ])('%s.specialties é array de Specialty', (name) => {
      expect(
        doc.components.schemas[name].properties?.specialties,
      ).toMatchObject({
        type: 'array',
        items: enumRef('Specialty'),
      });
    });

    it.each(['VehicleDto', 'VehicleResponseDto'])(
      '%s referencia FuelType e Transmission',
      (name) => {
        const props = doc.components.schemas[name].properties ?? {};

        expect(props.fuel).toEqual(enumProperty('FuelType'));
        expect(props.transmission).toEqual(enumProperty('Transmission'));
      },
    );

    it('MyListingResponseDto.status referencia ListingStatus', () => {
      expect(
        doc.components.schemas.MyListingResponseDto.properties?.status,
      ).toEqual(enumProperty('ListingStatus'));
    });
  });

  describe('união de agendamento (AppointmentResponseDto)', () => {
    const UNION_REF = { $ref: '#/components/schemas/AppointmentResponseDto' };
    const okSchema = (method: string, path: string) =>
      op(method, path).responses['200'].content?.['application/json']?.schema;

    it('é um schema nomeado: oneOf das três variantes com discriminator em myRole', () => {
      expect(doc.components.schemas.AppointmentResponseDto).toEqual({
        oneOf: [
          { $ref: '#/components/schemas/BuyerAppointmentResponseDto' },
          { $ref: '#/components/schemas/SellerAppointmentResponseDto' },
          { $ref: '#/components/schemas/InspectorAppointmentResponseDto' },
        ],
        discriminator: {
          propertyName: 'myRole',
          mapping: {
            BUYER: '#/components/schemas/BuyerAppointmentResponseDto',
            SELLER: '#/components/schemas/SellerAppointmentResponseDto',
            INSPECTOR: '#/components/schemas/InspectorAppointmentResponseDto',
          },
        },
      });
    });

    it('o schema registrado em buildOpenApiDocument é idêntico no /docs-json e no openapi.json', () => {
      const versioned = JSON.parse(
        readFileSync(new URL('../openapi.json', import.meta.url), 'utf8'),
      ) as Doc;

      expect(doc.components.schemas.AppointmentResponseDto).toEqual(
        appointmentResponseSchema(),
      );
      expect(versioned.components.schemas.AppointmentResponseDto).toEqual(
        appointmentResponseSchema(),
      );
    });

    it.each([
      ['get', '/appointments/{id}'],
      ['post', '/appointments/{id}/cancel'],
    ])('o 200 de %s %s referencia AppointmentResponseDto', (method, path) => {
      expect(okSchema(method, path)).toEqual(UNION_REF);
    });

    it('os itens de PaginatedAppointmentsResponseDto referenciam AppointmentResponseDto', () => {
      expect(
        doc.components.schemas.PaginatedAppointmentsResponseDto.properties
          ?.items,
      ).toMatchObject({
        type: 'array',
        items: UNION_REF,
      });
    });

    it('nenhum oneOf fica inline: o único é o do schema nomeado', () => {
      expect(findSchemas(doc, (s) => Array.isArray(s.oneOf))).toEqual([
        doc.components.schemas.AppointmentResponseDto,
      ]);
    });
  });

  describe('local da avaliação no agendamento', () => {
    it.each([
      'BuyerAppointmentResponseDto',
      'SellerAppointmentResponseDto',
      'InspectorAppointmentResponseDto',
    ])('%s.meetingArea é AppointmentMeetingAreaDto anulável', (name) => {
      const schema = doc.components.schemas[name];

      expect(schema.properties?.meetingArea).toMatchObject({
        allOf: [{ $ref: '#/components/schemas/AppointmentMeetingAreaDto' }],
        nullable: true,
      });
      expect(schema.required).toContain('meetingArea');
    });

    it('AppointmentMeetingAreaDto tem só neighborhood, city e state (BrazilianState)', () => {
      const area = doc.components.schemas.AppointmentMeetingAreaDto;

      expect(Object.keys(area?.properties ?? {}).sort()).toEqual([
        'city',
        'neighborhood',
        'state',
      ]);
      expect(
        findSchemas(
          area,
          (s) => s.$ref === '#/components/schemas/BrazilianState',
        ),
      ).toHaveLength(1);
    });
  });

  describe('erros que valem para toda rota', () => {
    it('toda operação documenta 429 (limite global do throttler) e 500, no formato de erro', () => {
      for (const [name, operation] of operations(doc)) {
        expect({ name, schema: errorSchema(operation, '429') }).toEqual({
          name,
          schema: ERROR_REF,
        });
        expect({ name, schema: errorSchema(operation, '500') }).toEqual({
          name,
          schema: ERROR_REF,
        });
      }
    });

    it('toda operação com corpo documenta 400, 413 e 415, no formato de erro', () => {
      const withBody = operations(doc).filter(
        ([, operation]) => operation.requestBody,
      );
      expect(withBody.length).toBeGreaterThan(0);

      for (const [name, operation] of withBody) {
        for (const status of ['400', '413', '415']) {
          expect({
            name,
            status,
            schema: errorSchema(operation, status),
          }).toEqual({
            name,
            status,
            schema: ERROR_REF,
          });
        }
      }
    });

    it('toda operação autenticada documenta 401', () => {
      const secured = operations(doc).filter(
        ([, operation]) => operation.security,
      );
      expect(secured.length).toBeGreaterThan(0);

      for (const [name, operation] of secured) {
        expect({ name, schema: errorSchema(operation, '401') }).toEqual({
          name,
          schema: ERROR_REF,
        });
      }
    });

    it('todo parâmetro {id} é uuid e a operação documenta o 400 de id inválido', () => {
      const withId = operations(doc).filter(([name]) => name.includes('{id}'));
      expect(withId.length).toBeGreaterThan(0);

      for (const [name, operation] of withId) {
        const id = operation.parameters?.find(
          (p) => p.name === 'id' && p.in === 'path',
        );
        expect({ name, schema: id?.schema }).toEqual({
          name,
          schema: { type: 'string', format: 'uuid' },
        });
        expect({ name, schema: errorSchema(operation, '400') }).toEqual({
          name,
          schema: ERROR_REF,
        });
      }
    });
  });

  describe('rotas', () => {
    it('GET / fica fora do contrato', () => {
      expect(doc.paths).not.toHaveProperty('/');
    });

    it.each([
      ['post', '/auth/register'],
      ['post', '/auth/login'],
      ['post', '/auth/email-verification/confirm'],
      ['post', '/auth/password-reset/request'],
      ['post', '/auth/password-reset/confirm'],
      ['get', '/listings'],
      ['post', '/listings'],
      ['get', '/listings/mine'],
      ['get', '/inspectors'],
    ])('%s %s documenta o 400 de validação', (method, path) => {
      expect(errorSchema(op(method, path), '400')).toEqual(ERROR_REF);
    });

    it('GET /inspectors responde PaginatedInspectorsResponseDto com itens InspectorResponseDto', () => {
      expect(
        op('get', '/inspectors').responses['200'].content?.['application/json']
          ?.schema,
      ).toEqual({
        $ref: '#/components/schemas/PaginatedInspectorsResponseDto',
      });
      const props =
        doc.components.schemas.PaginatedInspectorsResponseDto.properties ?? {};
      expect(Object.keys(props).sort()).toEqual([
        'items',
        'limit',
        'page',
        'total',
      ]);
      expect(props.items).toEqual({
        type: 'array',
        items: { $ref: '#/components/schemas/InspectorResponseDto' },
      });
    });

    it('GET /inspectors/{id} é pública, responde InspectorResponseDto e documenta o 400 e o 404', () => {
      const route = op('get', '/inspectors/{id}');
      const schema = (status: string) =>
        route?.responses[status]?.content?.['application/json']?.schema;

      expect([schema('200'), schema('400'), schema('404')]).toEqual([
        { $ref: '#/components/schemas/InspectorResponseDto' },
        ERROR_REF,
        ERROR_REF,
      ]);
      expect(route?.responses['404']?.description).toBe(
        'Avaliador não encontrado (ou ainda não verificado)',
      );
      expect(route?.security).toBeUndefined();
    });

    it('GET /inspectors documenta page (1 a 200) e limit (1 a 50) inteiros e cita os limites no 400', () => {
      const param = (name: string) =>
        op('get', '/inspectors').parameters?.find(
          (p) => p.name === name && p.in === 'query',
        )?.schema;

      expect(param('page')).toMatchObject({
        type: 'integer',
        minimum: 1,
        maximum: 200,
        default: 1,
      });
      expect(param('limit')).toMatchObject({
        type: 'integer',
        minimum: 1,
        maximum: 50,
        default: 20,
      });
      expect(op('get', '/inspectors').responses['400'].description).toContain(
        'page de 1 a 200, limit de 1 a 50',
      );
    });

    it('GET /inspectors documenta city, state e sort, com sort apontando para o enum InspectorSort', () => {
      const param = (name: string) =>
        op('get', '/inspectors').parameters?.find(
          (p) => p.name === name && p.in === 'query',
        );

      expect(param('city')?.schema).toMatchObject({
        type: 'string',
        maxLength: 100,
      });
      expect(param('state')?.schema).toMatchObject({
        allOf: [enumRef('BrazilianState')],
      });
      expect(param('sort')?.schema).toMatchObject({
        allOf: [enumRef('InspectorSort')],
        default: 'RECENT',
      });
    });

    it('GET /auth/me responde CurrentUserResponseDto, com roles obrigatório como array de Role', () => {
      expect(
        op('get', '/auth/me').responses['200'].content?.['application/json']
          ?.schema,
      ).toEqual({
        $ref: '#/components/schemas/CurrentUserResponseDto',
      });
      const schema = doc.components.schemas.CurrentUserResponseDto;
      expect(schema.properties?.roles).toMatchObject({
        type: 'array',
        items: enumRef('Role'),
      });
      expect(schema.required).toContain('roles');
    });

    it('POST /auth/register continua respondendo UserResponseDto, que não tem roles', () => {
      expect(
        op('post', '/auth/register').responses['201'].content?.[
          'application/json'
        ]?.schema,
      ).toEqual({
        $ref: '#/components/schemas/UserResponseDto',
      });
      expect(
        doc.components.schemas.UserResponseDto.properties,
      ).not.toHaveProperty('roles');
    });

    it('POST /auth/login continua com user do tipo UserResponseDto', () => {
      expect(doc.components.schemas.LoginResponseDto.properties?.user).toEqual({
        $ref: '#/components/schemas/UserResponseDto',
      });
    });

    type WithHeaders = Response & {
      headers?: Record<string, { description: string }>;
    };

    it('POST /auth/login documenta os headers Set-Cookie e Cache-Control: no-store no 200', () => {
      const ok = op('post', '/auth/login')?.responses['200'] as
        WithHeaders | undefined;

      expect(ok?.headers?.['Set-Cookie']?.description ?? '').toContain(
        'HttpOnly',
      );
      expect(ok?.headers?.['Cache-Control']?.description ?? '').toContain(
        'no-store',
      );
    });

    it('POST /auth/logout é pública, sem corpo, e documenta o 204 com os headers', () => {
      const route = op('post', '/auth/logout');
      const noContent = route?.responses['204'] as WithHeaders | undefined;

      expect(route).toBeDefined();
      expect(route?.security).toBeUndefined();
      expect(route?.requestBody).toBeUndefined();
      expect(noContent?.content).toBeUndefined();
      expect(Object.keys(noContent?.headers ?? {}).sort()).toEqual([
        'Cache-Control',
        'Set-Cookie',
      ]);
    });

    it('a descrição geral diz que as rotas autenticadas aceitam o cookie de sessão ou o Bearer', () => {
      const { description } = (
        doc as unknown as { info: { description: string } }
      ).info;

      expect(description).toContain('cookie de sessão');
      expect(description).toContain('Bearer');
    });

    it('a descrição geral diz que uma escrita vinda de outro site recebe 403 FORBIDDEN', () => {
      const { description } = (
        doc as unknown as { info: { description: string } }
      ).info;

      expect(description).toContain('outro site');
      expect(description).toContain('403 FORBIDDEN');
    });

    it('o LoginResponseDto tem só o user, obrigatório', () => {
      const schema = doc.components.schemas.LoginResponseDto;

      expect(Object.keys(schema.properties ?? {})).toEqual(['user']);
      expect(schema.required).toEqual(['user']);
    });

    it('o Set-Cookie do login não cita o accessToken', () => {
      const ok = op('post', '/auth/login')?.responses['200'] as
        WithHeaders | undefined;

      expect(ok?.headers?.['Set-Cookie']?.description).not.toContain(
        'accessToken',
      );
    });

    it('o único esquema de segurança é o cookie de sessão, com o nome __Host-', () => {
      const { securitySchemes } = doc.components as unknown as {
        securitySchemes: Record<string, unknown>;
      };

      expect(securitySchemes).toEqual({
        session: {
          type: 'apiKey',
          in: 'cookie',
          name: '__Host-carcheck_session',
        },
      });
    });

    it('toda rota autenticada pede o esquema session, e só as públicas ficam sem security', () => {
      const PUBLIC = [
        'GET /inspectors',
        'GET /inspectors/{id}',
        'GET /listings',
        'GET /listings/{id}',
        'GET /photos/{photoId}/{variant}',
        'POST /auth/login',
        'POST /auth/logout',
        'POST /auth/password-reset/confirm',
        'POST /auth/password-reset/request',
        'POST /auth/register',
      ];
      const all = operations(doc);
      const open = all
        .filter(([, operation]) => !operation.security)
        .map(([name]) => name)
        .sort();

      expect(open).toEqual(PUBLIC);
      for (const [name, operation] of all) {
        if (PUBLIC.includes(name)) continue;
        expect({ name, security: operation.security }).toEqual({
          name,
          security: [{ session: [] }],
        });
      }
    });

    it('GET /auth/me documenta o header Cache-Control: no-store no 200', () => {
      const ok = op('get', '/auth/me').responses['200'] as Response & {
        headers?: Record<string, { description: string }>;
      };

      expect(ok.headers?.['Cache-Control']?.description).toContain('no-store');
    });

    it.each(['/listings/mine', '/listings/mine/{id}'])(
      'GET %s documenta o header Cache-Control: no-store no 200',
      (path) => {
        const ok = op('get', path)?.responses['200'] as WithHeaders | undefined;

        expect(ok?.headers?.['Cache-Control']?.description ?? '').toContain(
          'no-store',
        );
      },
    );

    it('GET /inspectors/me documenta o header Cache-Control: no-store no 200', () => {
      const ok = op('get', '/inspectors/me').responses['200'] as Response & {
        headers?: Record<string, { description: string }>;
      };

      expect(ok.headers?.['Cache-Control']?.description).toContain('no-store');
    });

    it('PATCH /inspectors/me diz no 400 que city, state e address vêm juntos', () => {
      expect(
        op('patch', '/inspectors/me').responses['400'].description,
      ).toContain('city, state e address');
    });

    it('POST /appointments cita no 409 o avaliador sem endereço', () => {
      expect(
        op('post', '/appointments').responses['409'].description,
      ).toContain('avaliador sem endereço cadastrado');
    });

    it.each(['/appointments', '/appointments/{id}'])(
      'GET %s documenta o header Cache-Control: no-store no 200',
      (path) => {
        const ok = op('get', path).responses['200'] as Response & {
          headers?: Record<string, { description: string }>;
        };

        expect(ok.headers?.['Cache-Control']?.description).toEqual(
          expect.stringContaining('no-store'),
        );
      },
    );

    it('GET /auth/me documenta no 401 a conta que não existe mais, sem 404', () => {
      expect(errorSchema(op('get', '/auth/me'), '401')).toEqual(ERROR_REF);
      expect(op('get', '/auth/me').responses['401'].description).toContain(
        'conta que não existe mais',
      );
      expect(op('get', '/auth/me').responses).not.toHaveProperty('404');
    });

    it.each(['get', 'patch'])(
      '%s /inspectors/me documenta no 401 a conta que não existe mais (RolesGuard)',
      (method) => {
        expect(
          op(method, '/inspectors/me').responses['401'].description,
        ).toContain('conta que não existe mais');
      },
    );

    it.each(['get', 'patch'])(
      '%s /inspectors/me documenta o 403 com a mensagem do RolesGuard',
      (method) => {
        expect(
          op(method, '/inspectors/me').responses['403'].description,
        ).toContain('Sem permissão para esta ação');
      },
    );

    it.each([
      ['post', '/auth/email-verification/request'],
      ['post', '/auth/email-verification/confirm'],
      ['post', '/auth/password-reset/request'],
      ['post', '/auth/password-reset/confirm'],
      ['post', '/inspectors/me'],
      ['delete', '/listings/{id}'],
      ['post', '/listings/{id}/pause'],
      ['post', '/listings/{id}/activate'],
      ['post', '/listings/{id}/mark-sold'],
      ['post', '/appointments'],
      ['post', '/appointments/{id}/accept'],
      ['post', '/appointments/{id}/seller-accept'],
      ['post', '/appointments/{id}/seller-decline'],
      ['post', '/appointments/{id}/decline'],
      ['post', '/appointments/{id}/cancel'],
      ['post', '/admin/inspectors/{id}/verify'],
      ['post', '/admin/inspectors/{id}/unverify'],
      ['post', '/auth/phone/request'],
      ['post', '/auth/phone/confirm'],
    ])(
      '%s %s (com transação) cita no 409 o conflito de transação (repetir a requisição)',
      (method, path) => {
        expect(op(method, path).responses['409'].description).toContain(
          'Conflito ao processar, tente novamente',
        );
      },
    );
  });

  describe('confirmação de e-mail', () => {
    const REQUEST = '/auth/email-verification/request';
    const CONFIRM = '/auth/email-verification/confirm';
    type WithHeaders = Response & {
      headers?: Record<string, { description: string }>;
    };

    it.each([REQUEST, CONFIRM])(
      'POST %s responde 204 sem corpo, com Cache-Control: no-store',
      (path) => {
        const noContent = op('post', path)?.responses['204'] as
          WithHeaders | undefined;

        expect(noContent).toBeDefined();
        expect(noContent?.content).toBeUndefined();
        expect(
          noContent?.headers?.['Cache-Control']?.description ?? '',
        ).toContain('no-store');
      },
    );

    it.each([REQUEST, CONFIRM])(
      'POST %s (com transação) cita no 409 o conflito de transação',
      (path) => {
        expect(op('post', path)?.responses['409']?.description ?? '').toContain(
          'Conflito ao processar, tente novamente',
        );
      },
    );

    it('o request não tem corpo e documenta 401, 409 e os dois 429 de domínio', () => {
      const route = op('post', REQUEST);

      expect(route).toBeDefined();
      expect(route?.requestBody).toBeUndefined();
      expect(route?.responses['401']?.description ?? '').toContain(
        'conta que não existe mais',
      );
      expect(route?.responses['409']?.description ?? '').toContain(
        'já está confirmado',
      );
      for (const code of ['LINK_REQUEST_TOO_SOON', 'LINK_REQUEST_DAILY_LIMIT'])
        expect(route?.responses['429']?.description ?? '').toContain(code);
    });

    it('o confirm documenta o 400 e o tamanho do código', () => {
      const route = op('post', CONFIRM);

      expect(route?.responses['400']?.description ?? '').toContain(
        'LINK_INVALID',
      );
      expect(
        doc.components.schemas.ConfirmEmailVerificationDto?.properties?.token,
      ).toMatchObject({ type: 'string', minLength: 1, maxLength: 128 });
    });

    it('só o CurrentUserResponseDto tem emailVerified, obrigatório e boolean', () => {
      const current = doc.components.schemas.CurrentUserResponseDto;

      expect(current.properties?.emailVerified).toMatchObject({
        type: 'boolean',
        description: expect.any(String),
      });
      expect(current.required).toContain('emailVerified');
      expect(current.properties).not.toHaveProperty('emailVerifiedAt');
      expect(
        doc.components.schemas.UserResponseDto.properties,
      ).not.toHaveProperty('emailVerified');
    });

    it('só o CurrentUserResponseDto tem accountComplete, obrigatório e boolean', () => {
      const current = doc.components.schemas.CurrentUserResponseDto;
      const owners = Object.entries(doc.components.schemas)
        .filter(([, schema]) => schema.properties?.accountComplete)
        .map(([name]) => name);

      expect(owners).toEqual(['CurrentUserResponseDto']);
      expect(current.properties?.accountComplete).toMatchObject({
        type: 'boolean',
        description:
          'Se a conta já tem CPF, data de nascimento e celular confirmado, lido do banco a cada requisição. Não considera o e-mail (ver emailVerified). Sem esses dados, publicar anúncio, pedir avaliação e criar perfil de avaliador respondem 403 ACCOUNT_INCOMPLETE.',
      });
      expect(current.required).toContain('accountComplete');
    });

    it('a descrição do emailVerified cita EMAIL_NOT_VERIFIED, e não diz que nenhuma ação depende dele', () => {
      const current = doc.components.schemas.CurrentUserResponseDto;
      const description = (
        current.properties?.emailVerified as { description?: string }
      ).description;

      expect(description).toContain('EMAIL_NOT_VERIFIED');
      expect(description).not.toContain('Nenhuma ação depende disso');
    });
  });

  describe('sessão e troca de senha', () => {
    const REQUEST = '/auth/password-reset/request';
    const RESET = '/auth/password-reset/confirm';
    const CONFIRM = '/auth/email-verification/confirm';
    type WithHeaders = Response & {
      headers?: Record<string, { description: string }>;
    };

    it('toda operação autenticada descreve no 401 a conta que não existe mais ou que trocou a senha', () => {
      const descriptions = new Set(
        operations(doc)
          .filter(([, operation]) => operation.security)
          .map(([, operation]) => operation.responses['401']?.description),
      );

      expect([...descriptions]).toEqual([
        'Token ausente, inválido ou expirado, ou token válido de uma conta que não existe mais ou que trocou a senha',
      ]);
    });

    it.each([REQUEST, RESET])(
      'POST %s é pública e responde 204 sem corpo, com Cache-Control: no-store',
      (path) => {
        const route = op('post', path);
        const noContent = route?.responses['204'] as WithHeaders | undefined;

        expect(noContent).toBeDefined();
        expect(noContent?.content).toBeUndefined();
        expect(
          noContent?.headers?.['Cache-Control']?.description ?? '',
        ).toContain('no-store');
        expect(route?.security).toBeUndefined();
      },
    );

    it.each([REQUEST, RESET])(
      'POST %s documenta o 400 de validação e, no 409, o conflito de transação',
      (path) => {
        const responses = op('post', path)?.responses;

        expect(
          responses?.['400']?.content?.['application/json']?.schema,
        ).toEqual(ERROR_REF);
        expect(responses?.['409']?.description ?? '').toContain(
          'Conflito ao processar, tente novamente',
        );
      },
    );

    it('o pedido não documenta 401 nem os 429 por conta', () => {
      const route = op('post', REQUEST);

      expect(route).toBeDefined();
      expect(route?.responses).not.toHaveProperty('401');
      expect(route?.responses['429']?.description ?? '').not.toContain('LINK_');
    });

    it('a troca documenta o 400 com LINK_INVALID e os limites do código e da senha', () => {
      expect(op('post', RESET)?.responses['400']?.description ?? '').toContain(
        'LINK_INVALID',
      );
      expect(doc.components.schemas.ResetPasswordDto?.properties).toMatchObject(
        {
          token: { type: 'string', minLength: 1, maxLength: 128 },
          password: { type: 'string', minLength: 8, maxLength: 72 },
        },
      );
      expect(
        doc.components.schemas.RequestPasswordResetDto?.properties?.email,
      ).toMatchObject({ type: 'string', maxLength: 254 });
    });

    it('a confirmação de e-mail pede a sessão e documenta o 401 e o 403', () => {
      const route = op('post', CONFIRM);

      expect(route?.security).toEqual([{ session: [] }]);
      expect(errorSchema(route, '401')).toEqual(ERROR_REF);
      expect(route?.responses['403']?.description ?? '').toContain(
        'LINK_FROM_ANOTHER_ACCOUNT',
      );
    });
  });

  describe('e-mail confirmado e limite de pedidos', () => {
    const GUARDED = [
      '/listings',
      '/appointments',
      '/inspectors/me',
      '/auth/personal-data',
      '/auth/phone/request',
    ];

    it.each(GUARDED)(
      'POST %s documenta o 403 com EMAIL_NOT_VERIFIED, no formato de erro',
      (path) => {
        const route = op('post', path);

        expect(route?.responses['403']?.description ?? '').toContain(
          'EMAIL_NOT_VERIFIED',
        );
        expect(errorSchema(route, '403')).toEqual(ERROR_REF);
      },
    );

    it('nenhuma outra rota cita EMAIL_NOT_VERIFIED', () => {
      const citing = operations(doc)
        .filter(([, operation]) =>
          (operation.responses['403']?.description ?? '').includes(
            'EMAIL_NOT_VERIFIED',
          ),
        )
        .map(([name]) => name)
        .sort();

      expect(citing).toEqual(GUARDED.map((path) => `POST ${path}`).sort());
    });

    it('o 429 de POST /appointments cita também o limite por conta', () => {
      const description =
        op('post', '/appointments')?.responses['429']?.description ?? '';

      expect(description).toContain('APPOINTMENT_DAILY_LIMIT');
      expect(description).toContain('10 requisições por minuto por IP');
    });
  });

  describe('conta completa', () => {
    const COMPLETE_ONLY = ['/listings', '/appointments', '/inspectors/me'];

    it.each(COMPLETE_ONLY)(
      'POST %s documenta o 403 com os codes da conta, no formato de erro',
      (path) => {
        const route = op('post', path);
        const description = route?.responses['403']?.description ?? '';

        expect(description).toContain('EMAIL_NOT_VERIFIED');
        expect(description).toContain(
          'conta sem CPF, data de nascimento ou celular confirmado (ACCOUNT_INCOMPLETE)',
        );
        expect(errorSchema(route, '403')).toEqual(ERROR_REF);
      },
    );

    it('o 403 de POST /appointments continua citando o próprio anúncio e o próprio avaliador', () => {
      const description =
        op('post', '/appointments')?.responses['403']?.description ?? '';

      expect(description).toContain('no próprio anúncio');
      expect(description).toContain('consigo mesmo como avaliador');
    });

    it('nenhuma outra rota cita ACCOUNT_INCOMPLETE no 403', () => {
      const citing = operations(doc)
        .filter(([, operation]) =>
          (operation.responses['403']?.description ?? '').includes(
            'ACCOUNT_INCOMPLETE',
          ),
        )
        .map(([name]) => name)
        .sort();

      expect(citing).toEqual(
        COMPLETE_ONLY.map((path) => `POST ${path}`).sort(),
      );
    });
  });

  describe('laudo', () => {
    const PATH = '/appointments/{id}/report';
    const OPEN = 'A lista pode crescer; trate valor desconhecido sem quebrar.';

    it.each([
      ['InspectionItem', `Item avaliado no laudo. ${OPEN}`],
      ['InspectionResult', `Resultado de um item do laudo. ${OPEN}`],
    ])('o enum aberto %s tem descrição própria', (name, description) => {
      expect(doc.components.schemas[name]?.description ?? '').toBe(description);
    });

    it('o POST (com transação) cita no 409 o cedo demais e o conflito de transação', () => {
      const description = op('post', PATH)?.responses['409']?.description ?? '';

      expect(description).toContain('Conflito ao processar, tente novamente');
      expect(description).toContain('antes do início');
    });

    it('o GET documenta o header Cache-Control: no-store no 200', () => {
      const ok = op('get', PATH)?.responses['200'] as
        | (Response & { headers?: Record<string, { description: string }> })
        | undefined;

      expect(ok?.headers?.['Cache-Control']?.description ?? '').toContain(
        'no-store',
      );
    });

    it('os limites do parecer e da observação estão no contrato', () => {
      const { SubmitInspectionReportDto, InspectionReportItemDto } =
        doc.components.schemas;

      expect({
        conclusion: SubmitInspectionReportDto?.properties?.conclusion,
        note: InspectionReportItemDto?.properties?.note,
        items: SubmitInspectionReportDto?.properties?.items,
      }).toMatchObject({
        conclusion: { type: 'string', minLength: 20, maxLength: 2000 },
        note: { type: 'string', maxLength: 500, nullable: true },
        items: { type: 'array', minItems: 4, maxItems: 4 },
      });
    });

    it('availableActions diz que o laudo só é aceito a partir do startsAt', () => {
      const actions =
        doc.components.schemas.InspectorAppointmentResponseDto.properties
          ?.availableActions;

      expect(actions?.description).toContain('a partir do startsAt');
    });
  });

  describe('schemas', () => {
    it('toda $ref do documento aponta para um schema existente em components.schemas', () => {
      const dangling = findSchemas(doc, (s) => typeof s.$ref === 'string')
        .map((s) => s.$ref as string)
        .filter(
          (ref) =>
            !(
              ref.replace('#/components/schemas/', '') in doc.components.schemas
            ),
        );

      expect(dangling).toEqual([]);
    });

    it('a mapping do discriminador também aponta para schemas existentes', () => {
      const targets = findSchemas(doc, (s) => Boolean(s.discriminator)).flatMap(
        (s) =>
          Object.values(
            (s.discriminator as { mapping: Record<string, string> }).mapping,
          ),
      );

      expect(targets.length).toBeGreaterThan(0);
      for (const ref of targets) {
        expect(doc.components.schemas).toHaveProperty([
          ref.replace('#/components/schemas/', ''),
        ]);
      }
    });

    it('nenhum schema nem parâmetro usa type number: a API só tem inteiros', () => {
      const numbers = findSchemas(doc, (s) => s.type === 'number');

      expect(numbers).toEqual([]);
    });

    it('todo schema com format uuid ou date-time é type string', () => {
      const wrong = findSchemas(
        doc,
        (s) =>
          (s.format === 'uuid' || s.format === 'date-time') &&
          s.type !== 'string',
      );

      expect(wrong).toEqual([]);
    });

    it('nenhuma propriedade é um objeto sem estrutura (type object sem properties, allOf ou oneOf)', () => {
      const shapeless = findSchemas(
        doc,
        (s) =>
          s.type === 'object' &&
          !s.properties &&
          !s.allOf &&
          !s.oneOf &&
          !s.additionalProperties,
      );

      expect(shapeless).toEqual([]);
    });

    it('AppointmentInspectorDto.profileId é uuid string anulável', () => {
      expect(
        doc.components.schemas.AppointmentInspectorDto.properties?.profileId,
      ).toMatchObject({
        type: 'string',
        format: 'uuid',
        nullable: true,
      });
    });

    it.each([
      ['ErrorResponseDto', 'statusCode'],
      ['PaginatedListingsResponseDto', 'total'],
      ['PaginatedMyListingsResponseDto', 'total'],
      ['PaginatedAppointmentsResponseDto', 'total'],
      ['PaginatedInspectorsResponseDto', 'total'],
      ['ListingResponseDto', 'priceCents'],
      ['VehicleResponseDto', 'year'],
      ['InspectorResponseDto', 'basePriceCents'],
      ['InspectorAppointmentResponseDto', 'inspectorPayoutCents'],
      ['CreateListingDto', 'priceCents'],
      ['VehicleDto', 'mileageKm'],
      ['CreateInspectorProfileDto', 'serviceRadiusKm'],
    ])('%s.%s é integer', (schema, field) => {
      expect(doc.components.schemas[schema].properties?.[field]).toMatchObject({
        type: 'integer',
      });
    });

    it.each([
      'CreateInspectorProfileDto',
      'UpdateInspectorProfileDto',
      'InspectorResponseDto',
      'MyInspectorProfileResponseDto',
    ])('%s.serviceRadiusKm é deprecated e diz que não é usado', (name) => {
      const prop = doc.components.schemas[name].properties?.serviceRadiusKm;

      expect(prop).toMatchObject({ type: 'integer', deprecated: true });
      expect(prop?.description).toContain('Não é usado');
    });

    it.each([
      ['street', { minLength: 3, maxLength: 120 }],
      ['number', { minLength: 1, maxLength: 20 }],
      ['complement', { maxLength: 60 }],
      ['neighborhood', { minLength: 2, maxLength: 100 }],
      ['zipCode', { pattern: String.raw`^\d{5}-?\d{3}$` }],
    ])('InspectorAddressDto.%s tem %o', (field, expected) => {
      expect(
        doc.components.schemas.InspectorAddressDto?.properties?.[field],
      ).toMatchObject({ type: 'string', ...expected });
    });

    it('address é obrigatório no POST /inspectors/me e opcional no PATCH', () => {
      const { CreateInspectorProfileDto, UpdateInspectorProfileDto } =
        doc.components.schemas;

      expect(CreateInspectorProfileDto.required).toContain('address');
      expect(UpdateInspectorProfileDto.properties).toHaveProperty('address');
      expect(UpdateInspectorProfileDto.required ?? []).not.toContain('address');
    });

    it('o endereço completo só existe em MyInspectorProfileResponseDto; o público tem só neighborhood, anulável', () => {
      const { InspectorResponseDto, MyInspectorProfileResponseDto } =
        doc.components.schemas;

      expect(InspectorResponseDto.properties?.neighborhood).toMatchObject({
        type: 'string',
        nullable: true,
      });
      expect(InspectorResponseDto.properties).not.toHaveProperty('address');
      expect(MyInspectorProfileResponseDto.properties?.address).toMatchObject({
        allOf: [{ $ref: '#/components/schemas/InspectorAddressResponseDto' }],
        nullable: true,
      });
    });

    it.each([
      'page',
      'limit',
      'minPriceCents',
      'maxPriceCents',
      'minYear',
      'maxYear',
    ])('o parâmetro %s de GET /listings é integer', (name) => {
      const param = op('get', '/listings').parameters?.find(
        (p) => p.name === name,
      );

      expect(param?.schema).toMatchObject({ type: 'integer' });
    });

    it.each([
      ['ListingResponseDto', 'id'],
      ['MyListingResponseDto', 'id'],
      ['InspectorResponseDto', 'id'],
      ['UserResponseDto', 'id'],
    ])('%s.%s é uuid', (schema, field) => {
      expect(doc.components.schemas[schema].properties?.[field]).toMatchObject({
        type: 'string',
        format: 'uuid',
      });
    });

    it('ErrorResponseDto.timestamp é date-time', () => {
      expect(
        doc.components.schemas.ErrorResponseDto.properties?.timestamp,
      ).toMatchObject({
        type: 'string',
        format: 'date-time',
      });
    });
  });

  describe('determinismo (não muda sozinho na virada do ano)', () => {
    it.each([
      ['VehicleDto', 'year'],
      ['VehicleResponseDto', 'year'],
    ])('%s.%s não tem maximum e descreve a regra do ano', (schema, field) => {
      const prop = doc.components.schemas[schema].properties?.[field];

      expect(prop).not.toHaveProperty('maximum');
      expect(prop?.description).toContain('1950 até o ano atual + 1');
    });

    it.each(['minYear', 'maxYear'])(
      'o parâmetro %s de GET /listings não tem maximum e descreve a regra do ano',
      (name) => {
        const param = op('get', '/listings').parameters?.find(
          (p) => p.name === name,
        );

        expect(param?.schema).toMatchObject({ minimum: 1950 });
        expect(param?.schema).not.toHaveProperty('maximum');
        expect(
          param?.schema.description ??
            (param as { description?: string } | undefined)?.description,
        ).toContain('1950 até o ano atual + 1');
      },
    );

    it('o documento não contém o ano que vem como maximum', () => {
      const nextYear = new Date().getFullYear() + 1;

      expect(findSchemas(doc, (s) => s.maximum === nextYear)).toEqual([]);
    });
  });
});
