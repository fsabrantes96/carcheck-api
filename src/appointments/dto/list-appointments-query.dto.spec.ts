import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListAppointmentsQueryDto } from './list-appointments-query.dto.js';

/** Mesmas opções do ValidationPipe global (src/app.setup.ts). */
async function check(query: Record<string, unknown>) {
  const dto = plainToInstance(ListAppointmentsQueryDto, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return {
    dto: dto as unknown as Record<string, unknown>,
    errors: errors.flatMap((e) =>
      Object.keys(e.constraints ?? {}).map((c) => `${e.property}:${c}`),
    ),
  };
}

const DATE_PARAMS = ['startsFrom', 'startsBefore'] as const;

describe('ListAppointmentsQueryDto', () => {
  it('sem sort, vale RECENT', async () => {
    const { dto, errors } = await check({});

    expect({ errors, sort: dto.sort }).toEqual({ errors: [], sort: 'RECENT' });
  });

  describe.each(DATE_PARAMS)('%s', (param) => {
    it.each([
      '2026-12-21T00:00:00Z',
      '2026-12-21T00:00:00.000Z',
      '2026-12-21T00:00:00-03:00',
      '2026-12-21T23:59:59.999+03:00',
      '1900-01-01T00:00:00Z',
      '2099-12-31T23:59:59-03:00',
      '2028-02-29T12:00:00Z',
    ])('aceita %s', async (value) => {
      const { errors } = await check({ [param]: value });

      expect(errors).toEqual([]);
    });

    it.each([
      ['texto', 'amanhã'],
      ['vazio', ''],
      ['só a data', '2026-12-21'],
      ['sem fuso', '2026-12-21T00:00:00'],
      ['sem segundos', '2026-12-21T00:00Z'],
      ['fuso sem dois-pontos', '2026-12-21T00:00:00-0300'],
      ['+ decodificado como espaço', '2026-12-21T00:00:00 03:00'],
      ['fração com 1 dígito', '2026-12-21T00:00:00.5Z'],
      ['semana ISO', '2026-W52-1T00:00:00Z'],
      ['dia ordinal', '2026-355T00:00:00Z'],
      ['hora 24', '2026-12-21T24:00:00Z'],
      ['ano 1899', '1899-12-31T23:59:59Z'],
      ['ano 2100', '2100-01-01T00:00:00Z'],
      ['ano 0000', '0000-01-01T00:00:00Z'],
    ])('rejeita pelo formato: %s', async (_case, value) => {
      const { errors } = await check({ [param]: value });

      expect(errors).toContain(`${param}:matches`);
    });

    it.each(['2026-02-30T00:00:00Z', '2027-02-29T00:00:00-03:00'])(
      'rejeita a data que não existe: %s',
      async (value) => {
        const { errors } = await check({ [param]: value });

        expect(errors).toEqual([`${param}:isIso8601`]);
      },
    );

    it('rejeita o parâmetro repetido (chega como lista)', async () => {
      const { errors } = await check({
        [param]: ['2026-12-21T00:00:00Z', '2026-12-22T00:00:00Z'],
      });

      expect(errors).toContain(`${param}:matches`);
    });
  });

  describe('sort', () => {
    it.each(['RECENT', 'STARTS_AT_ASC'])('aceita %s', async (sort) => {
      const { errors } = await check({ sort });

      expect(errors).toEqual([]);
    });

    it.each(['STARTS_AT_DESC', 'recent', ''])('rejeita "%s"', async (sort) => {
      const { errors } = await check({ sort });

      expect(errors).toEqual(['sort:isEnum']);
    });
  });
});
